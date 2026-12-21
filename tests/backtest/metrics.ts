// Backtest core: replay the planner's weeks and compare an engine with the planner's real "Plan" numbers.
// Pure functions only. No workbook data lives in git; the real file is read only when REAL_ORDERS_FILE is set.
import { addDays } from "@/lib/dates";
import { parseWeekSheet, type Cell } from "@/lib/planning";

export interface Day {
  date: string;
  orders: number;
  plan: number; // the planner's "Plan <day>" for that day
}
export interface Series {
  id: string;
  name: string;
  /** Stock count (Inv. Jeeves) at the start of each week, keyed by the week's Monday. */
  weekStart: Record<string, number>;
  days: Day[]; // chronological, Monday..Sunday for each week that exists
}

export interface EngineInput {
  id: string;
  name: string;
  date: string;
  /** Projected on-hand at the START of `date` under the ledger being replayed. */
  stock: number;
  /** Known orders per date, from `date` forward (includes the next week's sheet, as the engine will have it in production). */
  ordersByDate: Record<string, number>;
  /** Typical pallet multiple for this product, inferred from the planner's history. */
  batch: number;
}
/** Return the cartons to produce on `date`. */
export type EngineFn = (input: EngineInput) => number;

/** Sheet "250" = 2022 week 50; "301" = 2023 week 1; 4-digit "2250" = 2022 week 50. Returns the Monday, or null. */
export function mondayOfSheet(name: string): string | null {
  const n = name.trim();
  let year: number, week: number;
  if (/^\d{3}$/.test(n)) { year = 2020 + Number(n[0]); week = Number(n.slice(1)); }
  else if (/^\d{4}$/.test(n)) { year = 2000 + Number(n.slice(0, 2)); week = Number(n.slice(2)); }
  else return null;
  if (week < 1 || week > 53) return null;
  const jan4 = Date.UTC(year, 0, 4);
  const monday = new Date(jan4 + ((week - 1) * 7 - ((new Date(jan4).getUTCDay() + 6) % 7)) * 86400000);
  return monday.toISOString().slice(0, 10);
}

const MON_FIRST = [1, 2, 3, 4, 5, 6, 0];

export function buildSeries(sheets: { name: string; rows: Cell[][] }[], maxWeeks = 43): Series[] {
  const weeks = sheets
    .map((s) => ({ s, monday: mondayOfSheet(s.name) }))
    .filter((w): w is { s: (typeof sheets)[number]; monday: string } => w.monday !== null)
    .sort((a, b) => a.monday.localeCompare(b.monday))
    .slice(0, maxWeeks);
  const byId = new Map<string, Series>();
  for (const { s, monday } of weeks) {
    for (const p of parseWeekSheet(s.name, s.rows).products) {
      const series = byId.get(p.id) ?? { id: p.id, name: p.name, weekStart: {}, days: [] };
      byId.set(p.id, series);
      series.weekStart[monday] = p.startStock;
      MON_FIRST.forEach((wd, i) => {
        const d = p.days[wd];
        series.days.push({ date: addDays(monday, i), orders: d?.orders ?? 0, plan: d?.plan ?? 0 });
      });
    }
  }
  return [...byId.values()];
}

export const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
/** Pallet multiple inferred from history: gcd of all positive plans, ignoring tiny/noisy values (<6). */
export function inferBatch(plans: number[]): number {
  const v = plans.filter((x) => x >= 6 && Number.isInteger(x));
  if (v.length === 0) return 1;
  const g = v.reduce(gcd);
  return g >= 6 ? g : 1;
}
export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

export interface Metrics {
  productDays: number;
  /** Both made the same call on whether to produce (>0) or not, over all product-days with orders or any plan. */
  produceAgreement: number;
  /** Over days where planner OR engine produces: engine quantity equals the planner's. */
  exactMatch: number;
  /** ...within one batch of the planner's quantity. */
  withinOneBatch: number;
  /** Share of product-days (with orders) ending with stock < 0. */
  plannerShortageRate: number;
  engineShortageRate: number;
  /** Share of product-days ending above that product's max level (2 x P75 of the planner's historical cover). */
  plannerExcessRate: number;
  engineExcessRate: number;
  plannerCartons: number;
  engineCartons: number;
}

export function replay(series: Series[], engine: EngineFn): Metrics {
  let productDays = 0, agree = 0, universe = 0, either = 0, exact = 0, near = 0;
  let pShort = 0, eShort = 0, pExc = 0, eExc = 0, withOrders = 0, pCartons = 0, eCartons = 0;
  for (const s of series) {
    const batch = inferBatch(s.days.map((d) => d.plan).filter((x) => x > 0));
    const orderMap: Record<string, number> = Object.fromEntries(s.days.map((d) => [d.date, d.orders]));
    // Planner ledger first, to derive the max level from the planner's own cover history.
    const ledgers: { date: string; i: number; pStart: number; pEnd: number }[] = [];
    let ps = 0;
    s.days.forEach((d, i) => {
      if (s.weekStart[d.date] !== undefined) ps = s.weekStart[d.date];
      const end = ps + d.plan - d.orders;
      ledgers.push({ date: d.date, i, pStart: ps, pEnd: end });
      ps = end;
    });
    const totalOrders = s.days.reduce((t, d) => t + d.orders, 0);
    const avgDaily = totalOrders / Math.max(1, s.days.length);
    const covers = ledgers.filter((l) => l.pEnd >= 0 && avgDaily > 0).map((l) => l.pEnd / avgDaily).sort((a, b) => a - b);
    const maxLevel = 2 * quantile(covers, 0.75) * avgDaily;

    let es = 0;
    s.days.forEach((d, i) => {
      if (s.weekStart[d.date] !== undefined) es = s.weekStart[d.date];
      const future: Record<string, number> = {};
      for (let k = i; k < s.days.length; k++) future[s.days[k].date] = orderMap[s.days[k].date];
      const q = Math.max(0, Math.round(engine({ id: s.id, name: s.name, date: d.date, stock: es, ordersByDate: future, batch })));
      const eEnd = es + q - d.orders;
      productDays++;
      pCartons += d.plan; eCartons += q;
      if (d.orders > 0 || d.plan > 0 || q > 0) { universe++; if ((d.plan > 0) === (q > 0)) agree++; }
      if (d.plan > 0 || q > 0) { either++; if (q === d.plan) exact++; if (Math.abs(q - d.plan) <= batch) near++; }
      if (d.orders > 0) {
        withOrders++;
        if (ledgers[i].pEnd < 0) pShort++;
        if (eEnd < 0) eShort++;
      }
      if (maxLevel > 0) { if (ledgers[i].pEnd > maxLevel) pExc++; if (eEnd > maxLevel) eExc++; }
      es = eEnd;
    });
  }
  const r = (a: number, b: number) => (b === 0 ? 0 : a / b);
  return {
    productDays,
    produceAgreement: r(agree, universe),
    exactMatch: r(exact, either),
    withinOneBatch: r(near, either),
    plannerShortageRate: r(pShort, withOrders),
    engineShortageRate: r(eShort, withOrders),
    plannerExcessRate: r(pExc, productDays),
    engineExcessRate: r(eExc, productDays),
    plannerCartons: pCartons,
    engineCartons: eCartons,
  };
}
