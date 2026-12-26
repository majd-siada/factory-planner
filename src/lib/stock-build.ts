// Stock building ("build stock like the planner does"): the requirement of one product on one day for make-to-stock and make-to-order.
// Pure and browser-safe. Cartons only. Day convention (saldo.ts): production of day D reaches the stock from D+1, so it serves the order-days AFTER D.
import { addDays, weekdayOf } from "./dates";
import { capByCapacity, roundToBatch, type DemandDay } from "./inventory";
import type { Learned } from "./learn-types";
import type { Register } from "./products";
import { own } from "./products";
import { DEFAULT_BUILD_DAYS, DEFAULT_FRIDAY_TARGET, DEFAULT_TRIGGER_DAYS, type BuildExplanation, type ProductionType } from "./stock-build-types";
import type { LearnedStore } from "./learn-types";

/** How many days ahead the build looks for order-days (and so how long the demand series for it has to be). */
export const BUILD_LOOKAHEAD_DAYS = 21;

export interface BuildInput {
  /** The plan date D. */
  date: string;
  type: ProductionType;
  /** Stock after D's orders, before D's own production (Saldo(D)); incoming receipts included. Reserve is NOT deducted here (it is part of the target). */
  saldo: number;
  /** Demand per day from D (index 0 = D itself), confirmed or estimated, after manual adjustments; at least BUILD_LOOKAHEAD_DAYS days. */
  demand: DemandDay[];
  buildDays: number;
  fridayTarget: number;
  safety: number;
  reserve: number;
  batchSize: number;
  capacity: number | null;
  /** Make to stock: produce only when the saldo is below the demand of the next `triggerDays` CALENDAR days (+ safety + reserve); default 1. */
  triggerDays?: number;
  /** Safety valve (make to stock): never make more than this many weeks of the expected demand (plus safety, reserve and a backlog); default 3. */
  maxProductionWeeks?: number;
  /** Produce trigger (calibration): a need below this many cartons is not produced (the planner does not start a run for a small gap). Default 0. */
  minNeed?: number;
}

export interface BuildResult extends BuildExplanation {
  /** The stock to hold after the day's production (make to stock: window + safety + reserve; make to order: the next order-day's confirmed orders). */
  target: number;
  /** The quantity to make: rounded up to whole pallets, then capped by the capacity. */
  production: number;
  pallets: number;
  capped: boolean;
  /** The safety valve cut the build (see `maxProductionWeeks`). */
  limited?: boolean;
}

/** The demand the engine sees on day `date` when only the past is known: today's orders, the next `confirmed` days from the file, the rest the average of the same weekday over the 4 weeks up to that day (estimated). Used by the backtest and the KPI plan match. */
export function demandFromHistory(orders: Map<string, number>, date: string, todayOrders: number, confirmed = 3, length = BUILD_LOOKAHEAD_DAYS + 2): DemandDay[] {
  const out: DemandDay[] = [{ date, orders: todayOrders, source: "confirmed" }];
  for (let i = 1; i < length; i++) {
    const d = addDays(date, i);
    const known = orders.get(d);
    if (i <= confirmed && known !== undefined) {
      out.push({ date: d, orders: known, source: "confirmed" });
      continue;
    }
    const k0 = Math.max(1, Math.ceil(i / 7));
    let sum = 0;
    let count = 0;
    for (let j = 0; j < 4; j++) {
      const v = orders.get(addDays(d, -7 * (k0 + j)));
      if (v !== undefined) (sum += v), count++;
    }
    out.push({ date: d, orders: count === 0 ? 0 : sum / count, source: "history" });
  }
  return out;
}

const source = (d: DemandDay): "confirmed" | "estimated" => (d.source === "confirmed" ? "confirmed" : "estimated");
const sundayOf = (date: string) => addDays(date, (7 - weekdayOf(date)) % 7);

/** The produce trigger (make to stock). CALENDAR days: the planner's rule on the real file is "the stock after today's orders does not cover tomorrow's demand" (the orders
 *  beside the next day's Plan), so a day without orders counts as a day (a weekend does not pull the trigger forward to the next order-day). */
function triggerCheck(input: BuildInput, ahead: DemandDay[]): { triggerDemand: number; triggered: boolean } {
  let left = Math.max(0.5, input.triggerDays ?? DEFAULT_TRIGGER_DAYS);
  let demandSum = 0;
  for (const d of ahead) {
    if (left <= 0) break;
    const share = Math.min(1, left);
    demandSum += d.orders * share;
    left -= share;
  }
  const triggerDemand = Math.ceil(demandSum);
  return { triggerDemand, triggered: input.saldo < triggerDemand + Math.max(0, input.safety) + Math.max(0, input.reserve) };
}

/** Only the quantity (the backtest asks for it millions of times): a make-to-stock product that is not triggered is answered without building the explanation. */
export function productionFor(input: BuildInput): number {
  if (input.type === "stock" && !triggerCheck(input, input.demand.slice(1, BUILD_LOOKAHEAD_DAYS + 1)).triggered) return 0;
  return requirementFor(input).production;
}

/** The requirement of one product on one day. */
export function requirementFor(input: BuildInput): BuildResult {
  const { date, type, saldo, batchSize } = input;
  const ahead = input.demand.slice(1, BUILD_LOOKAHEAD_DAYS + 1); // the days production of D can serve
  let orderDays: BuildExplanation["orderDays"] = [];
  let target = 0;
  let safety = 0;
  let reserve = 0;
  let nextWeekPart = 0;
  let fridayTarget: number | undefined;

  if (type === "order") {
    // Make to order: the confirmed orders of the next order-day not covered by stock; no safety, no reserve, no building. Nothing when there is no order.
    const next = ahead.find((d) => d.source === "confirmed" && d.orders > 0);
    if (next) {
      orderDays = [{ date: next.date, quantity: Math.ceil(next.orders), source: "confirmed" }];
      target = Math.ceil(next.orders);
    }
  } else {
    safety = Math.max(0, input.safety);
    reserve = Math.max(0, input.reserve);
    // Make to stock: the demand of the next `buildDays` order-days (a day with expected demand above 0), a fraction of the last one for a non-whole number
    let remaining = Math.max(0, input.buildDays);
    for (const d of ahead) {
      if (remaining <= 0) break;
      if (d.orders <= 0) continue;
      const share = Math.min(1, remaining);
      orderDays.push({ date: d.date, quantity: Math.ceil(d.orders * share), source: source(d) });
      remaining -= share;
    }
    let window = orderDays.reduce((s, d) => s + d.quantity, 0);
    nextWeekPart = orderDays.filter((d) => d.date > sundayOf(date)).reduce((s, d) => s + d.quantity, 0);
    if (weekdayOf(date) === 5) {
      // Friday: hold `fridayTarget` x next week's expected orders after Friday's production (never less than the usual window)
      const monday = addDays(date, 3);
      const nextWeek = ahead.filter((d) => d.date >= monday && d.date <= addDays(monday, 6));
      const expected = Math.ceil(nextWeek.reduce((s, d) => s + d.orders, 0));
      fridayTarget = input.fridayTarget;
      const part = Math.ceil(expected * input.fridayTarget);
      if (part > window) {
        orderDays = nextWeek.filter((d) => d.orders > 0).map((d) => ({ date: d.date, quantity: Math.ceil(d.orders * input.fridayTarget), source: source(d) }));
        window = orderDays.reduce((s, d) => s + d.quantity, 0);
        nextWeekPart = window;
      }
    }
    target = window + safety + reserve;
  }

  // Make to order with no confirmed order ahead: nothing is suggested (a negative saldo from today's orders is not a reason to build)
  // Make to stock: the planner produces when the stock after today's orders does not cover the next order-day(s); the target only decides HOW MUCH once triggered.
  let triggerDemand: number | undefined;
  let triggered: boolean | undefined;
  const triggerDays = type === "stock" ? Math.max(0.5, input.triggerDays ?? DEFAULT_TRIGGER_DAYS) : undefined;
  if (type === "stock" && triggerDays !== undefined) {
    const t = triggerCheck(input, ahead);
    triggerDemand = t.triggerDemand;
    triggered = t.triggered;
  }
  const needed = type === "order" && orderDays.length === 0 ? 0 : triggered === false ? 0 : Math.max(0, Math.ceil(target - saldo));
  const rounded = needed > 0 && needed < (input.minNeed ?? 0) ? 0 : roundToBatch(needed, batchSize);
  // Safety valve: a build never exceeds `maxProductionWeeks` of the expected weekly demand (+ safety, reserve and what is already owed): a product with no history of its own
  // must not be built to a runaway target.
  const weekDemand = Math.ceil(ahead.slice(0, 7).reduce((s, d) => s + d.orders, 0));
  const valve = type === "stock" ? roundToBatch(Math.ceil((input.maxProductionWeeks ?? 3) * weekDemand + safety + reserve + Math.max(0, -saldo)), batchSize) : Infinity;
  const limited = rounded > valve;
  const production = capByCapacity(Math.min(rounded, valve), input.capacity, batchSize);
  const sum = (src: "confirmed" | "estimated") => orderDays.filter((d) => d.source === src).reduce((s, d) => s + d.quantity, 0);
  return {
    type,
    orderDays,
    confirmed: sum("confirmed"),
    estimated: sum("estimated"),
    nextWeekPart,
    safety,
    reserve,
    saldo,
    needed,
    rounded,
    buildDays: input.buildDays,
    ...(fridayTarget !== undefined ? { fridayTarget } : {}),
    ...(triggerDays !== undefined ? { triggerDays, triggerDemand, triggered } : {}),
    target,
    production,
    pallets: batchSize > 0 ? production / batchSize : 0,
    capped: production < Math.min(rounded, valve),
    ...(limited ? { limited: true } : {}),
  };
}

const n = (x: number) => Math.round(x).toLocaleString("en-US");
const nsv = (x: number) => Math.round(x).toLocaleString("sv-SE").replace(/\u00a0/g, " ");

/** The "Why N cartons?" sentence for the build, in the UI language. */
export function explainBuild(b: BuildExplanation & { target?: number }, lang: "en" | "sv" = "en", batchSize = 1): string {
  const sv = lang === "sv";
  const f = sv ? nsv : n;
  const total = b.confirmed + b.estimated;
  const days = b.orderDays.length;
  if (b.type === "stock" && b.triggered === false) {
    return sv
      ? `Bygger lager: lager efter dagens order ${f(b.saldo)} täcker de kommande ${b.triggerDays} dagarna (${f(b.triggerDemand ?? 0)}${b.safety + b.reserve > 0 ? ` + säkerhet/reserv ${f(b.safety + b.reserve)}` : ""}): ingen produktion.`
      : `Build stock: stock after today's orders ${f(b.saldo)} covers the next ${b.triggerDays} day(s) (${f(b.triggerDemand ?? 0)}${b.safety + b.reserve > 0 ? ` + safety/reserve ${f(b.safety + b.reserve)}` : ""}): nothing to produce.`;
  }
  if (b.type === "order") {
    if (days === 0) return sv ? "Tillverkas mot order: ingen bekräftad order, inget att producera." : "Make to order: no confirmed order, nothing to produce.";
    return sv
      ? `Tillverkas mot order: bekräftad order ${f(b.confirmed)} (${b.orderDays[0].date}); lager efter dagens order ${f(b.saldo)}; behov ${f(b.needed)} -> avrundat uppåt till ${f(b.rounded)}${batchSize > 1 ? ` (hela pallar om ${f(batchSize)})` : ""}.`
      : `Make to order: confirmed order ${f(b.confirmed)} (${b.orderDays[0].date}); stock after today's orders ${f(b.saldo)}; need ${f(b.needed)} -> rounded up to ${f(b.rounded)}${batchSize > 1 ? ` (whole pallets of ${f(batchSize)})` : ""}.`;
  }
  const estimatedNote = b.estimated > 0 ? (sv ? ` varav ${f(b.estimated)} uppskattat${b.nextWeekPart > 0 ? " för nästa vecka" : ""}` : ` incl. ${f(b.estimated)} estimated${b.nextWeekPart > 0 ? " for next week" : ""}`) : "";
  const head =
    b.fridayTarget !== undefined && days > 0 && b.nextWeekPart > 0 && b.nextWeekPart === total
      ? sv
        ? `fredag: ${Math.round(b.fridayTarget * 100)} % av nästa veckas förväntade order ${f(total)}${estimatedNote}`
        : `Friday: ${Math.round(b.fridayTarget * 100)}% of next week's expected orders ${f(total)}${estimatedNote}`
      : sv
        ? `kommande ${days} orderdagar ${f(total)}${estimatedNote}`
        : `next ${days} order-days ${f(total)}${estimatedNote}`;
  const parts = sv ? `${head} + säkerhet ${f(b.safety)} + reserv ${f(b.reserve)}` : `${head} + safety ${f(b.safety)} + reserve ${f(b.reserve)}`;
  const target = total + b.safety + b.reserve;
  return sv
    ? `Bygger lager: ${parts} = mål ${f(target)}; lager efter dagens order ${f(b.saldo)}; behov ${f(b.needed)} -> avrundat uppåt till ${f(b.rounded)}${batchSize > 1 ? ` (hela pallar om ${f(batchSize)})` : ""}.`
    : `Build stock: ${parts} = target ${f(target)}; stock after today's orders ${f(b.saldo)}; need ${f(b.needed)} -> rounded up to ${f(b.rounded)}${batchSize > 1 ? ` (whole pallets of ${f(batchSize)})` : ""}.`;
}

// ---------- which products use it, and with which parameters ----------

/** What the engine knows about a product's stock building. `type` undefined = not decided: the existing rule (coverage) stays in force. */
export interface BuildSetting {
  type?: ProductionType;
  /** true = learned (assumed, confirm); false = the user's (register, accepted or typed). */
  typeAssumed?: boolean;
  buildDays?: number;
  buildDaysAssumed?: boolean;
  fridayTarget?: number;
  fridayTargetAssumed?: boolean;
  triggerDays?: number;
  triggerDaysAssumed?: boolean;
}
export type BuildSettings = Record<string, BuildSetting>;

const usable = <T,>(l: Learned<T> | undefined): l is Learned<T> & { value: T } => !!l && l.value !== null && (l.source === "user" || l.reliable);

/** Per product: the register's values (the user's) win over accepted / reliable learned values; the rest is decided by the engine (defaults, assumed). */
export function buildSettingsFrom(register: Register, learned: LearnedStore | undefined | null): BuildSettings {
  const out: BuildSettings = {};
  const ids = new Set<string>([...Object.keys(register), ...(learned?.products ?? []).map((p) => p.id)]);
  const byId = new Map((learned?.products ?? []).map((p) => [p.id, p]));
  for (const id of ids) {
    const r = own(register, id);
    const l = byId.get(id);
    const s: BuildSetting = {};
    if (r?.productionType) Object.assign(s, { type: r.productionType, typeAssumed: false });
    else if (usable(l?.productionType)) Object.assign(s, { type: l!.productionType!.value, typeAssumed: l!.productionType!.source !== "user" });
    if (r?.buildDays !== undefined) Object.assign(s, { buildDays: r.buildDays, buildDaysAssumed: false });
    else if (usable(l?.buildDays)) Object.assign(s, { buildDays: l!.buildDays!.value, buildDaysAssumed: l!.buildDays!.source !== "user" });
    if (r?.fridayTarget !== undefined) Object.assign(s, { fridayTarget: r.fridayTarget, fridayTargetAssumed: false });
    else if (usable(l?.fridayTarget)) Object.assign(s, { fridayTarget: l!.fridayTarget!.value, fridayTargetAssumed: l!.fridayTarget!.source !== "user" });
    if (r?.triggerDays !== undefined) Object.assign(s, { triggerDays: r.triggerDays, triggerDaysAssumed: false });
    else if (usable(l?.triggerDays)) Object.assign(s, { triggerDays: l!.triggerDays!.value, triggerDaysAssumed: l!.triggerDays!.source !== "user" });
    if (s.type !== undefined) out[id] = s;
  }
  return out;
}

/** The parameters to use: the setting's, else the defaults (flagged assumed). */
export function resolveBuild(s: BuildSetting): { buildDays: number; fridayTarget: number; triggerDays: number; assumed: boolean; assumedFields: string[] } {
  const assumedFields = [
    ...(s.typeAssumed ? ["productionType"] : []),
    ...(s.buildDays === undefined || s.buildDaysAssumed ? ["buildDays"] : []),
    ...(s.fridayTarget === undefined || s.fridayTargetAssumed ? ["fridayTarget"] : []),
    ...(s.triggerDays === undefined || s.triggerDaysAssumed ? ["triggerDays"] : []),
  ];
  return {
    assumedFields,
    triggerDays: s.triggerDays ?? DEFAULT_TRIGGER_DAYS,
    buildDays: s.buildDays ?? DEFAULT_BUILD_DAYS,
    fridayTarget: s.fridayTarget ?? DEFAULT_FRIDAY_TARGET,
    assumed: !!s.typeAssumed || s.buildDays === undefined || !!s.buildDaysAssumed || s.fridayTarget === undefined || !!s.fridayTargetAssumed,
  };
}
