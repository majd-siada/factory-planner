// Backtest and calibration (pure, browser-safe): replay the history day by day with the workbook's day convention (saldo.ts) and compare what the engine
// would produce with what the planner's Plan says. Two rules are compared: the existing coverage rule ("before") and the stock-build rule ("after").
// The parameters of the stock-build rule (production type, build days, Friday target, produce trigger) are calibrated per product on the OLDER weeks and
// judged on the most recent weeks the calibration never saw: both numbers are reported, so overfitting shows.
import { addDays, weekdayOf } from "./dates";
import type { DemandDay } from "./inventory";
import { percentile, requirement } from "./inventory";
import { DEFAULT_LEARN_SETTINGS } from "./learn-types";
import { learnFromSheets, weekKeyOf, weekSheetsOf } from "./learn";
import { parseWeekSheet, suggestLine, DEFAULT_LOOKAHEAD_DAYS, type Cell, type ProductWeek } from "./planning";
import { own, type Register } from "./products";
import { saldoSeries } from "./saldo";
import type { LineId } from "./settings-types";
import { demandFromHistory, productionFor } from "./stock-build";
import { BUILD_DAYS_RANGE, DEFAULT_BUILD_DAYS, DEFAULT_FRIDAY_TARGET, DEFAULT_TRIGGER_DAYS, FRIDAY_TARGET_RANGE, TRIGGER_DAYS_RANGE, type BacktestReport, type Metrics, type ProductionType } from "./stock-build-types";

export interface BacktestOptions {
  /** Most recent weeks kept out of the calibration and used to judge it (default 20). */
  holdoutWeeks?: number;
  /** Orders of the next days known on the day (confirmed): D+1 .. D+confirmedDays; further days use the same-weekday 4-week average (default 3). */
  confirmedDays?: number;
  register?: Register;
  now?: Date;
  /** Calibrate (search the parameters of) only products with at least this many production runs in the older weeks (default 8); the others only choose their rule. */
  minRuns?: number;
  /** Called after every product: the worker shows "Calibrating ... (n of N)". */
  onProgress?: (done: number, total: number) => void;
}

/** The calibrated rule is recommended when it beats BOTH the learned defaults and the old coverage rule on the hold-out by MORE than this share of produce agreement (0.5 point). */
export const RECOMMENDATION_MARGIN = 0.005;

interface PDay {
  date: string;
  wd: number;
  orders: number;
  plan: number;
  /** Stock at the start of the day / after its orders / after its production, on the workbook's own trajectory. */
  start: number;
  saldo: number;
  end: number;
}
interface Prod {
  id: string;
  name: string;
  line: LineId | null;
  days: PDay[];
  orders: Map<string, number>;
}

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
// The grids are kept small on purpose (calibration cost: one scored replay per candidate per product); the ends (build days 10, Friday target 1.5, trigger 5) are edges.
const BUILD_GRID = [1, 1.5, 2, 3, 4, 6, 10]; // build days: 1 to 10 in halves
const FRIDAY_GRID = [0.5, 0.9, 1.3, 1.5];
const TRIGGER_DAYS_GRID = [0.5, 1, 2, 3];
const TRIGGER_GRID = [0, 1]; // x one pallet (x 1 carton without a pallet size)

// ---------- metrics ----------

class Acc {
  n = 0;
  agree = 0;
  plannerRuns = 0;
  onePallet = 0;
  pct20 = 0;
  cartonsE = 0;
  cartonsP = 0;
  orderDays = 0;
  shortE = 0;
  shortP = 0;
  excessBase = 0;
  excessE = 0;
  excessP = 0;
  add(e: number, p: number, orders: number, batch: number) {
    if (e <= 0 && p <= 0 && orders <= 0) return; // nothing happens that day
    this.n++;
    if (e > 0 === p > 0) this.agree++;
    if (p > 0) {
      this.plannerRuns++;
      if (e > 0 && Math.abs(e - p) <= Math.max(1, batch)) this.onePallet++;
      if (e > 0 && Math.abs(e - p) <= 0.2 * p) this.pct20++;
    }
  }
  /** Volume: what the engine makes on ITS OWN stock trajectory (its production reaches its own stock) against the planner's Plan, every day. */
  addCartons(eSim: number, p: number) {
    this.cartonsE += eSim;
    this.cartonsP += p;
  }
  addStock(orders: number, endE: number, endP: number, max: number | null) {
    if (orders > 0) {
      this.orderDays++; // a shortage is a negative END of day: the orders beside a day's Plan are covered by that Plan (saldo.ts)
      if (endE < 0) this.shortE++;
      if (endP < 0) this.shortP++;
    }
    if (max !== null) {
      this.excessBase++;
      if (endE > max) this.excessE++;
      if (endP > max) this.excessP++;
    }
  }
  merge(o: Acc) {
    for (const k of Object.keys(this) as (keyof Acc)[]) if (typeof this[k] === "number") (this as unknown as Record<string, number>)[k] += o[k] as number;
  }
  metrics(): Metrics {
    const r = (a: number, b: number) => (b === 0 ? null : Math.round((a / b) * 1000) / 1000);
    return {
      produceAgreement: r(this.agree, this.n),
      withinOnePallet: r(this.onePallet, this.plannerRuns),
      within20pct: r(this.pct20, this.plannerRuns),
      shortageRate: r(this.shortE, this.orderDays),
      excessRate: r(this.excessE, this.excessBase),
      plannerShortageRate: r(this.shortP, this.orderDays),
      plannerExcessRate: r(this.excessP, this.excessBase),
      cartonsEngine: Math.round(this.cartonsE),
      cartonsPlanner: Math.round(this.cartonsP),
      n: this.n,
    };
  }
}

// ---------- the history of one product ----------

/** Line given to a product that has none (register or name rules) so the backtest still counts what the planner produces. */
const DEFAULT_BACKTEST_LINE: LineId = 1;

function productsOf(weeks: { monday: string; products: ProductWeek[] }[], register: Register): Prod[] {
  const byId = new Map<string, Prod>();
  const carried = new Map<string, number>();
  for (const w of weeks) {
    const seen = new Set<string>();
    for (const p of w.products) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      let prod = byId.get(p.id);
      if (!prod) byId.set(p.id, (prod = { id: p.id, name: p.name, line: null, days: [], orders: new Map() }));
      prod.name = p.name || prod.name;
      const present = DAY_ORDER.filter((d) => p.days[d]);
      const series = saldoSeries(present.map((d) => ({ orders: p.days[d]!.orders, plan: p.days[d]!.plan, cell: p.days[d]!.saldoCell })), carried.get(p.id) ?? p.startStock);
      series.forEach((s, k) => {
        const date = addDays(w.monday, (present[k] + 6) % 7);
        prod.days.push({ date, wd: present[k], orders: s.orders, plan: s.plan, start: s.start, saldo: s.saldo, end: s.end });
        prod.orders.set(date, s.orders);
      });
      if (series.length > 0) carried.set(p.id, series[series.length - 1].end);
    }
  }
  for (const prod of byId.values()) {
    const saved = own(register, prod.id);
    prod.line = (saved?.line ?? suggestLine(prod.name) ?? null) as LineId | null;
  }
  return [...byId.values()];
}

const demandOn = (prod: Prod, day: PDay, confirmed: number): DemandDay[] => demandFromHistory(prod.orders, day.date, day.orders, confirmed);

// ---------- the rules ----------

interface Params {
  /** "coverage" = the existing coverage rule (no production type): chosen for a product when neither building stock nor making to order imitates its planner better. */
  type: ProductionType | "coverage";
  buildDays: number;
  fridayTarget: number;
  /** Produce (make to stock) when the saldo does not cover the next `triggerDays` order-days. */
  triggerDays: number;
  /** x one pallet */
  trigger: number;
}
interface Static {
  batch: number;
  reserve: number;
  maxLevel: number | null;
}

const build = (p: Params, s: Static, day: PDay, saldo: number, demand: DemandDay[]) =>
  p.type === "coverage" ? legacy(s, saldo + day.orders, demand) : productionFor({ date: day.date, type: p.type, saldo, demand, buildDays: p.buildDays, fridayTarget: p.fridayTarget, triggerDays: p.triggerDays, safety: 0, reserve: s.reserve, batchSize: s.batch, capacity: null, minNeed: p.trigger * Math.max(1, s.batch) });

const legacy = (s: Static, start: number, demand: DemandDay[]) => {
  const coverage = DEFAULT_LOOKAHEAD_DAYS + 1;
  const forecast = Math.ceil(demand.slice(0, coverage).reduce((t, d) => t + d.orders, 0));
  return requirement({ onHand: start, reserve: s.reserve, forecast, safety: 0, batchSize: s.batch }).production;
};

type Rule = (day: PDay, state: { start: number }, demand: DemandDay[]) => number;

/** Replays a rule over the days: `actual` = on the workbook's own stock trajectory (compares the day's decision); the engine's own stock is simulated separately for the shortage / excess rates. */
function replay(days: { day: PDay; demand: DemandDay[] }[], rule: Rule, s: Static, acc: Acc): void {
  let sim = days.length > 0 ? days[0].day.start : 0;
  for (const { day, demand } of days) {
    // the decision on the workbook's own stock (for the agreement with the planner's Plan)
    const e = rule(day, { start: day.start }, demand);
    acc.add(e, day.plan, day.orders, s.batch);
    // the engine's own stock trajectory (production available from the next day)
    const eSim = rule(day, { start: sim }, demand);
    acc.addCartons(eSim, day.plan);
    const saldoSim = sim - day.orders;
    acc.addStock(day.orders, saldoSim + eSim, day.end, s.maxLevel);
    sim = saldoSim + eSim;
  }
}

interface Score {
  /** share of the active days where produce / no-produce agrees with the planner (decision on the planner's own stock) */
  agree: number;
  /** |engine volume on its own trajectory - planner volume| / planner volume */
  gap: number;
  /** mean quantity error on the days both produce, relative to the usual run */
  qerr: number;
}

/** The three numbers a candidate is judged by: agreement first, then volume, then quantity per run. */
const scoreOf = (days: { day: PDay; demand: DemandDay[] }[], rule: Rule, s: Static): Score => {
  const scale = Math.max(1, s.batch, days.reduce((t, d) => t + d.day.plan, 0) / Math.max(1, days.filter((d) => d.day.plan > 0).length));
  let active = 0;
  let agree = 0;
  let qerr = 0;
  let sim = days.length > 0 ? days[0].day.start : 0;
  let simSum = 0;
  let planSum = 0;
  for (const { day, demand } of days) {
    const e = rule(day, { start: day.start }, demand);
    if (e > 0 || day.plan > 0) {
      active++;
      if (e > 0 === day.plan > 0) agree++;
      qerr += Math.abs(e - day.plan) / scale;
    }
    // volume: the engine on its own stock must make about what the planner made
    const eSim = rule(day, { start: sim }, demand);
    sim = sim - day.orders + eSim;
    simSum += eSim;
    planSum += day.plan;
  }
  return { agree: active === 0 ? 1 : agree / active, gap: Math.abs(simSum - planSum) / Math.max(1, planSum), qerr: active === 0 ? 0 : qerr / active };
};

/** a is better than b: agreement first; among candidates within one point of agreement the volume closest to the planner's (2 points of volume to count); then the quantity per run. */
const better = (a: Score, b: Score): boolean => {
  if (a.agree > b.agree + 0.01) return true;
  if (b.agree > a.agree + 0.01) return false;
  if (a.gap < b.gap - 0.02) return true;
  if (b.gap < a.gap - 0.02) return false;
  return a.qerr < b.qerr * 0.97;
};

/** The best candidate by `better`; the incumbent stays unless a candidate is better by it (so noise is not fitted). */
function pickBest(days: { day: PDay; demand: DemandDay[] }[], s: Static, incumbent: Params, cands: Params[], cache: Map<string, Score> = new Map()): Params {
  const rule = (p: Params): Rule => (day, st, demand) => build(p, s, { ...day, start: st.start }, st.start - day.orders, demand);
  const scored = (p: Params): Score => {
    const key = `${p.type}|${p.buildDays}|${p.fridayTarget}|${p.triggerDays}|${p.trigger}`;
    let sc = cache.get(key);
    if (!sc) cache.set(key, (sc = scoreOf(days, rule(p), s)));
    return sc;
  };
  let best = incumbent;
  let bestScore = scored(incumbent);
  // early exit: the incumbent already agrees with the planner almost every day and its volume is right: nothing to search
  if (bestScore.agree >= 0.98 && bestScore.gap <= 0.05) return incumbent;
  for (const c of cands) {
    const sc = scored(c);
    if (better(sc, bestScore)) (best = c), (bestScore = sc);
  }
  return best;
}

/** The rule only (no parameter search): the learned default, make to order or the old coverage rule, whichever imitates the planner best on the older weeks. */
function chooseRule(days: { day: PDay; demand: DemandDay[] }[], s: Static, base: Params, typed = false): Params {
  // A product with no evidence on the older weeks (few days with orders or Plan) falls back to the old coverage rule: no stock is built on nothing (a typed value is never demoted).
  const evidence = days.filter((d) => d.day.plan > 0 || d.day.orders > 0).length;
  if (!typed && evidence < 20) return { ...base, type: "coverage" };
  return pickBest(days, s, base, [{ ...base, type: "order" as const }, { ...base, type: "coverage" as const }]);
}

/** Coordinate search per product: build days, Friday target and trigger for make to stock, the trigger for make to order, the old coverage rule as a third candidate.
 *  Agreement with the planner decides first; within a point of it the volume closest to the planner's; a change must beat the incumbent (the learned defaults). */
function calibrate(days: { day: PDay; demand: DemandDay[] }[], s: Static, base: Params): Params {
  const cache = new Map<string, Score>(); // a candidate is replayed once per product
  const tune = (start: Params): Params => {
    let p = pickBest(days, s, start, BUILD_GRID.map((buildDays) => ({ ...start, buildDays })), cache);
    if (start.type === "stock") {
      p = pickBest(days, s, p, TRIGGER_DAYS_GRID.map((triggerDays) => ({ ...p, triggerDays })), cache);
      p = pickBest(days, s, p, FRIDAY_GRID.map((fridayTarget) => ({ ...p, fridayTarget })), cache);
    }
    return pickBest(days, s, p, TRIGGER_GRID.map((trigger) => ({ ...p, trigger })), cache);
  };
  const asStock = tune({ ...base, type: "stock" });
  const asOrder = pickBest(days, s, { ...base, type: "order" }, TRIGGER_GRID.map((trigger) => ({ ...base, type: "order" as const, trigger })), cache);
  const first = base.type === "order" ? asOrder : asStock;
  const second = base.type === "order" ? asStock : asOrder;
  return pickBest(days, s, first, [second, { ...base, type: "coverage" }], cache);
}

// ---------- the report ----------

export function runBacktest(sheets: { name: string; rows: Cell[][] }[], opts: BacktestOptions = {}): BacktestReport {
  const register = opts.register ?? {};
  const now = opts.now ?? new Date();
  const confirmed = opts.confirmedDays ?? 3;
  const minRuns = opts.minRuns ?? 8;
  const all = weekSheetsOf(sheets, now);
  const allParsed = all.map(({ sheet, monday }) => ({ monday, products: parseWeekSheet(sheet.name, sheet.rows).products }));
  // The last weeks of a file are often not filled in yet (the Plan is still empty): they would count as "the planner did not produce". Dropped from the tail
  // while a week's total Plan is under half the median of the 8 weeks before it.
  const planOf = (w: { products: ProductWeek[] }) => w.products.reduce((s, p) => s + Object.values(p.days).reduce((t, d) => t + (d?.plan ?? 0), 0), 0);
  let keep = allParsed.length;
  while (keep > 9) {
    const median = percentile(allParsed.slice(keep - 9, keep - 1).map(planOf), 0.5) ?? 0;
    if (median > 0 && planOf(allParsed[keep - 1]) < 0.5 * median) keep--;
    else break;
  }
  const parsed = allParsed.slice(0, keep);
  const excludedWeeks = allParsed.slice(keep).map((w) => weekKeyOf(w.monday));
  const holdout = Math.min(opts.holdoutWeeks ?? 20, Math.max(1, Math.floor(parsed.length / 3)));
  const split = parsed.length - holdout;
  const holdFrom = parsed[split]?.monday ?? "9999-12-31";
  const trainSheets = all.slice(0, split).map((w) => w.sheet);
  void excludedWeeks;
  // the defaults learned from the OLDER weeks only (no look at the hold-out)
  const learned = new Map(learnFromSheets(trainSheets, register, undefined, DEFAULT_LEARN_SETTINGS, now).products.map((p) => [p.id, p]));

  const before = { train: new Acc(), hold: new Acc() };
  const after = { train: new Acc(), hold: new Acc() };
  const defaults = { train: new Acc(), hold: new Acc() };
  const byType = { stock: new Acc(), order: new Acc(), coverage: new Acc() };
  const byLine = new Map<LineId, Acc>();
  const calibrated: BacktestReport["calibrated"] = [];
  const topErrors: NonNullable<BacktestReport["topErrors"]> = [];
  const byProduct: NonNullable<BacktestReport["byProduct"]> = [];
  let noLine = 0;
  let noLineCartons = 0;
  let totalCartons = 0;
  let edgeDemoted = 0;

  const allProducts = productsOf(parsed, register);
  let done = 0;
  for (const prod of allProducts) {
    opts.onProgress?.(done++, allProducts.length);
    // No line (neither the register nor the name rules): the planner produces it all the same, so it stays in the numbers on the default line, flagged and counted.
    const lineDefaulted = !prod.line;
    if (lineDefaulted) {
      prod.line = DEFAULT_BACKTEST_LINE;
      noLine++;
    }
    const l = learned.get(prod.id);
    const saved = own(register, prod.id);
    const batch = saved?.cartonCount ?? (l?.palletSize.value && l.palletSize.reliable ? l.palletSize.value : 1);
    const trainDays = prod.days.filter((d) => d.date < holdFrom && d.wd >= 1 && d.wd <= 5).map((day) => ({ day, demand: demandOn(prod, day, confirmed) }));
    const holdDays = prod.days.filter((d) => d.date >= holdFrom && d.wd >= 1 && d.wd <= 5).map((day) => ({ day, demand: demandOn(prod, day, confirmed) }));
    if (holdDays.length === 0) continue;
    const ends = prod.days.filter((d) => d.date < holdFrom && d.end > 0).map((d) => d.end);
    const p75 = percentile(ends, 0.75);
    const s: Static = { batch, reserve: saved?.reserve ?? 0, maxLevel: p75 === null ? null : 2 * p75 };
    const base: Params = { type: (saved?.productionType ?? l?.productionType?.value ?? "stock") as ProductionType, buildDays: l?.buildDays?.value ?? DEFAULT_BUILD_DAYS, fridayTarget: l?.fridayTarget?.value ?? DEFAULT_FRIDAY_TARGET, triggerDays: l?.triggerDays?.value ?? DEFAULT_TRIGGER_DAYS, trigger: 0 };
    const runs = trainDays.filter((d) => d.day.plan > 0).length;
    // Few runs: the parameters are not tuned (no evidence), but the RULE is still chosen: a product the planner barely produces must not be built as stock
    // just because learning had nothing to say (the guard: the default stock rule over-producing is a cost like any other).
    let tuned = runs >= minRuns ? calibrate(trainDays, s, base) : chooseRule(trainDays, s, base, saved?.productionType !== undefined);
    // A parameter sitting at the EDGE of its range (trigger 5, build days 10, Friday target 1.5) means the data did not decide it (the search ran into the wall, or the
    // learned default was never tuned): never leave such a value silently: the product falls back to the coverage rule (a typed type is never demoted).
    if (tuned.type === "stock" && saved?.productionType === undefined && (tuned.triggerDays >= TRIGGER_DAYS_RANGE.max || tuned.buildDays >= BUILD_DAYS_RANGE.max || tuned.fridayTarget >= FRIDAY_TARGET_RANGE.max)) {
      tuned = { ...tuned, type: "coverage" };
      edgeDemoted++;
    }
    const ruleOf = (p: Params): Rule => (day, st, demand) => build(p, s, { ...day, start: st.start }, st.start - day.orders, demand);
    const legacyRule: Rule = (_day, st, demand) => legacy(s, st.start, demand);
    replay(trainDays, legacyRule, s, before.train);
    replay(holdDays, legacyRule, s, before.hold);
    replay(trainDays, ruleOf(tuned), s, after.train);
    replay(holdDays, ruleOf(tuned), s, after.hold);
    replay(trainDays, ruleOf(base), s, defaults.train);
    replay(holdDays, ruleOf(base), s, defaults.hold);
    const typeAcc = byType[tuned.type];
    const asType: ProductionType = tuned.type === "coverage" ? base.type === "coverage" ? "stock" : base.type : tuned.type;
    replay(holdDays, ruleOf(tuned), s, typeAcc);
    if (prod.line) replay(holdDays, ruleOf(tuned), s, byLine.get(prod.line) ?? byLine.set(prod.line, new Acc()).get(prod.line)!);
    const single = new Acc();
    replay(holdDays, ruleOf(tuned), s, single);
    const om = single.metrics();
    if (lineDefaulted) noLineCartons += om.cartonsPlanner;
    totalCartons += om.cartonsPlanner;
    byProduct.push({ ...(lineDefaulted ? { lineDefaulted: true } : {}), productId: prod.id, productionType: asType, coverage: tuned.type === "coverage", line: prod.line, n: om.n, produceAgreement: om.produceAgreement, cartonsEngine: om.cartonsEngine, cartonsPlanner: om.cartonsPlanner, buildDays: tuned.buildDays, fridayTarget: tuned.fridayTarget, triggerDays: tuned.triggerDays });
    topErrors.push({ productId: prod.id, productionType: asType, coverage: tuned.type === "coverage", line: prod.line, engine: om.cartonsEngine, planner: om.cartonsPlanner });
    calibrated.push({ productId: prod.id, productionType: asType, coverage: tuned.type === "coverage", buildDays: tuned.buildDays, fridayTarget: tuned.fridayTarget, triggerDays: tuned.triggerDays, minNeed: tuned.trigger * Math.max(1, batch) });
  }
  const score = (m: Metrics) => m.produceAgreement ?? -1;
  const [mBefore, mAfter, mDefaults] = [before.hold.metrics(), after.hold.metrics(), defaults.hold.metrics()];
  const recommendation: BacktestReport["recommendation"] = score(mAfter) > Math.max(score(mBefore), score(mDefaults)) + RECOMMENDATION_MARGIN ? "calibrated" : score(mDefaults) > score(mBefore) + RECOMMENDATION_MARGIN ? "defaults" : "coverage";
  const week = (i: number) => (parsed[i] ? weekKeyOf(parsed[i].monday) : "");
  return {
    train: { fromWeek: week(0), toWeek: week(split - 1) },
    holdout: { fromWeek: week(split), toWeek: week(parsed.length - 1) },
    before: before.hold.metrics(),
    after: after.hold.metrics(),
    trainBefore: before.train.metrics(),
    trainAfter: after.train.metrics(),
    defaults: defaults.hold.metrics(),
    trainDefaults: defaults.train.metrics(),
    byType: { stock: byType.stock.metrics(), order: byType.order.metrics(), coverage: byType.coverage.metrics() },
    byLine: Object.fromEntries([...byLine.entries()].sort(([a], [b]) => a - b).map(([line, acc]) => [line, acc.metrics()])),
    calibrated,
    topErrors: topErrors.sort((a, b) => Math.abs(b.engine - b.planner) - Math.abs(a.engine - a.planner)).slice(0, 10),
    byProduct,
    productsWithoutLine: noLine,
    productsWithoutLineCartonShare: totalCartons > 0 ? noLineCartons / totalCartons : 0,
    edgeDemoted,
    recommendation,
    ...(excludedWeeks.length > 0 ? { excludedWeeks } : {}),
  };
}
