// Inventory rules from docs/business-rules.md. Pure functions only (no files,
// no database), so they are easy to test. See tests/inventory.test.ts.
//
// For one product on one date:
//   available = on hand - strategic reserve - reserved   (can be negative)
//   position  = available + incoming
//   target   = forecast demand over the coverage period + safety stock
//   net      = max(0, target - position)
//   produce  = net rounded up to whole batches (pallets), capped by capacity
import { saldoSeries } from "./saldo";
import { addDays, weekdayOf } from "./dates";
import { type ProductWeek } from "./planning";

// ---------- movements ----------

/** count = physical stock count (sets on-hand at the START of its date); production/receipt add;
 *  shipment subtracts; adjustment adds its (possibly negative) quantity. */
export const MOVEMENT_KINDS = ["count", "production", "shipment", "receipt", "adjustment"] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];

export interface Movement {
  productId: string;
  date: string; // YYYY-MM-DD
  kind: MovementKind;
  quantity: number;
}

/**
 * On-hand stock at the START of `asOf`.
 *
 * Starts from the latest count on or before `asOf` (a recorded `count` movement wins over the
 * workbook's `baseline` on the same date), then rolls each earlier day forward:
 *   + production + receipts + adjustments - shipments
 * For a day without any recorded `shipment`, that day's confirmed orders (`dailyOrders`) count as shipped.
 * For a day without recorded `production`, the planner's Plan (`plannedProduction`) counts as made.
 * Without any count the stock is 0.
 */
export function rollOnHand(input: {
  asOf: string;
  baseline?: { date: string; quantity: number };
  movements: Movement[];
  dailyOrders: (date: string) => number;
  /** The planner's Plan for a day, used when no production was recorded for it (the same rule as the plan view). */
  plannedProduction?: (date: string) => number;
}): number {
  const { asOf, movements } = input;
  let count: { date: string; quantity: number } | undefined = input.baseline && input.baseline.date <= asOf ? input.baseline : undefined;
  for (const m of movements) {
    if (m.kind === "count" && m.date <= asOf && (!count || m.date >= count.date)) count = { date: m.date, quantity: m.quantity };
  }
  if (!count) return 0;
  let stock = count.quantity;
  const byDate = new Map<string, Movement[]>();
  for (const m of movements) if (m.date >= count.date && m.date < asOf) (byDate.get(m.date) ?? byDate.set(m.date, []).get(m.date)!).push(m);
  for (let d = count.date; d < asOf; d = addDays(d, 1)) {
    let shipped = 0;
    let hasShipment = false;
    let hasProduction = false;
    for (const m of byDate.get(d) ?? []) {
      if (m.kind === "production") hasProduction = true;
      if (m.kind === "production" || m.kind === "receipt" || m.kind === "adjustment") stock += m.quantity;
      else if (m.kind === "shipment") {
        shipped += m.quantity;
        hasShipment = true;
      }
    }
    if (!hasProduction && input.plannedProduction) stock += input.plannedProduction(d);
    stock -= hasShipment ? shipped : input.dailyOrders(d);
  }
  return stock;
}

// ---------- the rules ----------

export interface StockPosition {
  onHand: number;
  reserved: number;
  /** Strategic reserve: stock that is held back and always reduces what is available. */
  reserve: number;
  /** onHand - reserve - reserved. Negative when the reserve is larger than the stock. */
  available: number;
  incoming: number;
  position: number;
}

/** available = on hand - reserve - reserved; position = available + incoming. */
export function stockPosition(onHand: number, reserved = 0, incoming = 0, reserve = 0): StockPosition {
  const available = onHand - reserve - reserved;
  return { onHand, reserved, reserve, available, incoming, position: available + incoming };
}

export interface DemandDay {
  date: string;
  orders: number;
  source: "confirmed" | "history";
  /** true if a manual forecast adjustment changed this day (see adjustments.ts). */
  adjusted?: boolean;
}

export interface Forecast {
  total: number;
  confirmed: number;
  estimated: number;
  days: DemandDay[];
}

/**
 * Demand per day for `days` days from `start`: the orders in the file where the day is filled in
 * (`confirmedOrders(date)` returns a number), otherwise the average of the same weekday in the
 * last weeks (`weekdayAverage`, index 0 = Sunday ... 6 = Saturday).
 */
export function demandSeries(
  start: string,
  days: number,
  confirmedOrders: (date: string) => number | undefined,
  weekdayAverage: readonly number[],
): DemandDay[] {
  const out: DemandDay[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(start, i);
    const confirmed = confirmedOrders(date);
    out.push(confirmed !== undefined ? { date, orders: confirmed, source: "confirmed" } : { date, orders: weekdayAverage[weekdayOf(date)] ?? 0, source: "history" });
  }
  return out;
}

/** Forecast demand over the first `coverageDays` days of a demand series. */
export function forecastDemand(series: DemandDay[], coverageDays: number): Forecast {
  const days = series.slice(0, Math.max(0, Math.floor(coverageDays)));
  const sum = (src: DemandDay["source"]) => Math.ceil(days.filter((d) => d.source === src).reduce((s, d) => s + d.orders, 0));
  const confirmed = sum("confirmed");
  const estimated = sum("history");
  return { total: confirmed + estimated, confirmed, estimated, days };
}

/** Target inventory = forecast demand over the coverage period + safety stock. */
export function targetInventory(forecastTotal: number, safety: number): number {
  return forecastTotal + Math.max(0, safety);
}

/** Net production requirement = MAX(0, target - position). */
export function netRequirement(target: number, position: number): number {
  return Math.max(0, Math.ceil(target - position));
}

/** Round up to whole batches (default: pallet multiples). A batch size of 1 or less means no rounding. */
export function roundToBatch(quantity: number, batchSize = 1): number {
  if (quantity <= 0) return 0;
  const b = batchSize > 1 ? batchSize : 1;
  return Math.ceil(quantity / b) * b;
}

/** Cap by line capacity (cartons per day), keeping whole batches. A capacity below one batch gives the capacity itself. */
export function capByCapacity(quantity: number, capacity: number | null, batchSize = 1): number {
  if (capacity === null || quantity <= capacity) return quantity;
  const b = batchSize > 1 ? batchSize : 1;
  const whole = Math.floor(capacity / b) * b;
  return whole > 0 ? whole : Math.max(0, Math.floor(capacity));
}

/** The ONE requirement calculation, used by the inventory view AND the plan view. */
export interface Requirement {
  available: number;
  position: number;
  target: number;
  /** max(0, target - position), before rounding. */
  net: number;
  /** net rounded UP to whole pallets (batches), before the capacity cap. */
  rounded: number;
  /** Production: `rounded`, capped by capacity in whole pallets. */
  production: number;
  /** Pallets started: production / pallet size rounded up (a whole number unless capacity cut it; check production % size). Size 1 = no pallet rounding: 1 if anything is produced. */
  pallets: number;
  capped: boolean;
}

export function requirement(input: {
  onHand: number;
  reserve?: number;
  reserved?: number;
  incoming?: number;
  /** Forecast demand over the coverage period. */
  forecast: number;
  safety?: number;
  minLevel?: number | null;
  batchSize?: number | null;
  capacity?: number | null;
}): Requirement {
  const pos = stockPosition(input.onHand, input.reserved ?? 0, input.incoming ?? 0, input.reserve ?? 0);
  const target = Math.max(targetInventory(input.forecast, input.safety ?? 0), input.minLevel ?? 0); // a set minimum level lifts the target
  const net = netRequirement(target, pos.position);
  const batch = input.batchSize ?? 1;
  const rounded = roundToBatch(net, batch);
  const production = capByCapacity(rounded, input.capacity ?? null, batch);
  // Pallets started: a capacity cap below a whole pallet still counts as 1 (production % size !== 0 then); size 1 = no pallet rounding.
  const pallets = batch > 1 ? Math.ceil(production / batch) : production > 0 ? 1 : 0;
  return { available: pos.available, position: pos.position, target, net, rounded, production, pallets, capped: production < rounded };
}

// ---------- projection ----------

/** Start-of-day stock for each day of `demand`, if nothing more is made (and `plan[i]` is made on day i, if given). */
export function projectStartStock(position: number, demand: number[], plan: number[] = []): number[] {
  const out: number[] = [];
  let stock = position;
  for (let i = 0; i < demand.length; i++) {
    out.push(stock);
    stock += (plan[i] ?? 0) - demand[i];
  }
  return out;
}

/** End-of-day stock for each day: start + plan[i] - demand[i] (the sheet's Saldo of the next day). */
export function projectEndStock(position: number, demand: number[], plan: number[] = [], arrivals: number[] = []): number[] {
  // The workbook's day convention (saldo.ts): the orders listed beside a day's Plan are covered by that Plan, so the end of day i is start + plan[i] - demand[i]
  // (= the sheet's Saldo cell of day i + 1); `arrivals[i]` (goods received on day i) are in the warehouse that day.
  const starts = projectStartStock(position, demand, demand.map((_, i) => (plan[i] ?? 0) + (arrivals[i] ?? 0)));
  return starts.map((s, i) => s + (plan[i] ?? 0) + (arrivals[i] ?? 0) - demand[i]);
}

/** Target on each day: demand of that day and the following (coverage - 1) days + safety. */
export function targetSeries(demand: number[], coverageDays: number, safety: number): number[] {
  const c = Math.max(1, Math.floor(coverageDays));
  return demand.map((_, i) => targetInventory(Math.ceil(demand.slice(i, i + c).reduce((s, n) => s + n, 0)), safety));
}

/** First date where end-of-day stock is below zero (shortage prediction). */
export function firstShortageDate(dates: string[], endStock: number[]): string | null {
  const i = endStock.findIndex((s) => s < 0);
  return i === -1 ? null : dates[i];
}

/** First date where end-of-day stock is above `maxLevel` (excess prediction). */
export function firstExcessDate(dates: string[], endStock: number[], maxLevel: number | null): string | null {
  if (maxLevel === null) return null;
  const i = endStock.findIndex((s) => s > maxLevel);
  return i === -1 ? null : dates[i];
}

/** Latest day production can start and still meet the first shortage: shortage date - lead time, never before `asOf`. */
export function productionDate(shortageDate: string | null, leadTimeDays: number, asOf: string): string | null {
  if (shortageDate === null) return null;
  const d = addDays(shortageDate, -Math.max(0, Math.floor(leadTimeDays)));
  return d < asOf ? asOf : d;
}

/** The first date (after `asOf`) when the stock, starting with `position + produced`, is below target again. */
export function nextCycleDate(dates: string[], position: number, produced: number, demand: number[], targets: number[]): string | null {
  const starts = projectStartStock(position + produced, demand);
  for (let i = 1; i < dates.length; i++) if (starts[i] < targets[i]) return dates[i];
  return null;
}

// ---------- parameters and data-derived defaults ----------

export interface ProductParams {
  safety: number | null;
  minLevel: number | null;
  maxLevel: number | null;
  batchSize: number | null;
  leadTimeDays: number | null;
  capacity: number | null; // cartons per day
  coverageDays: number | null;
  /** Strategic reserve in cartons: always deducted from the available stock (available = on hand - reserve - reserved). */
  reserve: number | null;
}
export const PARAM_KEYS = ["safety", "minLevel", "maxLevel", "batchSize", "leadTimeDays", "capacity", "coverageDays", "reserve"] as const;
export type ParamKey = (typeof PARAM_KEYS)[number];
export const EMPTY_PARAMS: ProductParams = { safety: null, minLevel: null, maxLevel: null, batchSize: null, leadTimeDays: null, capacity: null, coverageDays: null, reserve: null };

export interface ParamValue {
  value: number | null;
  /** true = not set by anyone, the value is a data-derived default: show "assumed, confirm". */
  assumed: boolean;
  /** Where the value comes from: an explicit setting, the register (cartons per pallet), or a data-derived default. */
  source?: "setting" | "register" | "learned" | "default";
}
export type ResolvedParams = Record<ParamKey, ParamValue>;

/** Saved value wins; an unset (null) one uses the data-derived default and is flagged assumed. */
export function resolveParams(saved: ProductParams, defaults: ProductParams): ResolvedParams {
  const out = {} as ResolvedParams;
  for (const k of PARAM_KEYS) out[k] = saved[k] !== null ? { value: saved[k], assumed: false, source: "setting" } : { value: defaults[k], assumed: true, source: "default" };
  return out;
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** The pallet size: the largest g >= 2 (a pairwise gcd) of which at least 80% of the quantities are multiples,
 *  so one stray quantity does not spoil it. 1 if there is none. */
export function palletSize(quantities: number[]): number {
  const unique = [...new Set(quantities)];
  const candidates = new Set<number>();
  for (let i = 0; i < unique.length; i++) for (let j = i + 1; j < unique.length; j++) candidates.add(gcd(unique[i], unique[j]));
  for (const q of unique) candidates.add(q);
  const need = Math.ceil(quantities.length * 0.8);
  let best = 1;
  for (const g of candidates) {
    if (g > best && quantities.filter((q) => q % g === 0).length >= need) best = g;
  }
  return best;
}

/** p-th percentile (0-1) with linear interpolation. Empty -> null. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const v = [...values].sort((a, b) => a - b);
  const pos = (v.length - 1) * p;
  const lo = Math.floor(pos);
  return v[lo] + (v[Math.ceil(pos)] - v[lo]) * (pos - lo);
}

/** Average orders per weekday (index 0 = Sunday ... 6 = Saturday) over the given weeks (most recent `k`). Days without data -> 0. */
export function weekdayAverages(weeks: ProductWeek[], k: number): number[] {
  const recent = weeks.slice(-Math.max(1, k));
  return Array.from({ length: 7 }, (_, d) => {
    const seen = recent.filter((w) => w.days[d] !== undefined);
    return seen.length === 0 ? 0 : seen.reduce((s, w) => s + (w.days[d]?.orders ?? 0), 0) / seen.length;
  });
}

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Chronological days of the given weeks with the book stock at the end of each day (start + plan - orders). */
function historyDays(weeks: ProductWeek[]): { end: number; saldo: number; plan: number; orders: number }[] {
  const out: { end: number; saldo: number; plan: number; orders: number }[] = [];
  let carried = 0;
  let first = true;
  for (const w of weeks) {
    const days = DAY_ORDER.flatMap((d) => (w.days[d] ? [{ orders: w.days[d]!.orders, plan: w.days[d]!.plan, cell: w.days[d]!.saldoCell }] : []));
    // the workbook's day convention (saldo.ts): a day's own production reaches the next day; `end` = stock after the day's production
    const series = saldoSeries(days, first ? w.startStock : carried); // carried whenever there is a previous week; the count opens the first one
    first = false;
    for (const p of series) out.push({ end: p.end, saldo: p.saldo, plan: p.plan, orders: p.orders });
    if (series.length > 0) carried = series[series.length - 1].end;
  }
  return out;
}

/**
 * Defaults derived from the product's history (chronological weeks), used when nobody has set a value:
 *  - batchSize:  greatest common divisor of the quantities the planner made (pallet pattern), at least 3 productions
 *  - safety:     (P25 of end-of-day stock / next-day orders, minus 1) x average daily orders, at least 8 observations
 *  - maxLevel:   2 x the 75th percentile of historical end-of-day stock
 *  - minLevel:   the safety stock
 *  - leadTime 0, capacity unset, coverage = `coverageDays`
 */
export function deriveDefaults(history: ProductWeek[], coverageDays: number): ProductParams {
  return deriveStats(history, coverageDays).params;
}

/** deriveDefaults plus the observations behind each value (how many production quantities, stock/orders ratios and stock days it saw). */
export function deriveStats(history: ProductWeek[], coverageDays: number): { params: ProductParams; made: number[]; ratios: number[]; positiveEnds: number[] } {
  const days = historyDays(history);
  const made = days.map((d) => d.plan).filter((q) => q > 0 && Number.isInteger(q));
  const batch = made.length >= 3 ? palletSize(made) : 1;

  const ratios: number[] = [];
  for (let i = 0; i + 1 < days.length; i++) if (days[i].plan > 0 && days[i + 1].orders > 0) ratios.push(days[i].end / days[i + 1].orders);
  const avgDaily = days.length === 0 ? 0 : days.reduce((s, d) => s + d.orders, 0) / days.length;
  const p25 = ratios.length >= 8 ? percentile(ratios, 0.25) : null;
  const safety = p25 === null ? 0 : Math.ceil(Math.max(0, p25 - 1) * avgDaily);

  const positive = days.map((d) => d.end).filter((s) => s > 0);
  const p75 = percentile(positive, 0.75);
  return {
    params: {
      safety,
      minLevel: safety,
      maxLevel: p75 === null ? null : Math.ceil(2 * p75),
      batchSize: batch > 1 ? batch : 1,
      leadTimeDays: 0,
      capacity: null,
      coverageDays,
      reserve: 0,
    },
    made,
    ratios,
    positiveEnds: positive,
  };
}

// ---------- explanation ----------

export interface ExplainParts {
  position: number;
  onHand: number;
  reserved: number;
  /** Strategic reserve (default 0). */
  reserve?: number;
  /** onHand - reserve - reserved (default: position - incoming). */
  available?: number;
  incoming: number;
  coverageDays: number;
  forecast: number;
  forecastConfirmed: number;
  forecastEstimated: number;
  safety: number;
  target: number;
  net: number;
  recommended: number;
  batchSize: number;
  capped: boolean;
  /** Labels of the manual forecast adjustments that changed the forecast, e.g. "+20% promotion". */
  adjustments?: string[];
}

export type ExplainLang = "en" | "sv";

/** Plain-language reason for one item, with the numbers behind it (English or Swedish). */
export function explain(p: ExplainParts, lang: ExplainLang = "en"): string {
  const sv = lang === "sv";
  const stock = `${sv ? "Lager" : "Stock"} ${fmt(p.position)}` + (p.reserve || p.reserved || p.incoming
    ? sv
      ? ` (i lager ${fmt(p.onHand)}, reserv ${fmt(p.reserve ?? 0)}, reserverat ${fmt(p.reserved)}, inkommande ${fmt(p.incoming)})`
      : ` (on hand ${fmt(p.onHand)}, reserve ${fmt(p.reserve ?? 0)}, reserved ${fmt(p.reserved)}, incoming ${fmt(p.incoming)})`
    : "");
  const days = sv ? `${p.coverageDays} ${p.coverageDays === 1 ? "dag" : "dagar"}` : `${p.coverageDays} day${p.coverageDays === 1 ? "" : "s"}`;
  const demand = (sv ? `order kommande ${days} ${fmt(p.forecast)}` : `orders next ${days} ${fmt(p.forecast)}`) +
    (p.forecastEstimated > 0 ? (sv ? ` (${fmt(p.forecastConfirmed)} bekräftade, ${fmt(p.forecastEstimated)} uppskattade från historik)` : ` (${fmt(p.forecastConfirmed)} confirmed, ${fmt(p.forecastEstimated)} estimated from history)`) : "");
  const adjusted = p.adjustments && p.adjustments.length > 0 ? ` (${sv ? "justerad" : "adjusted"} ${p.adjustments.join(", ")})` : "";
  const head = `${stock}; ${demand}${adjusted}; ${sv ? "säkerhetslager" : "safety"} ${fmt(p.safety)}; ${sv ? "mål" : "target"} ${fmt(p.target)}`;
  if (p.net === 0) return sv ? `${head}. Lagret täcker målet: inget att producera.` : `${head}. Stock covers the target: nothing to produce.`;
  // "= 30 pallets x 144": whole pallets (batches) counted in cartons
  const pallets = p.batchSize > 1 && p.recommended % p.batchSize === 0 ? p.recommended / p.batchSize : null;
  const batches = pallets === null ? "" : sv ? ` = ${pallets} ${pallets === 1 ? "pall" : "pallar"} x ${p.batchSize}` : ` = ${pallets} ${pallets === 1 ? "pallet" : "pallets"} x ${p.batchSize}`;
  const round =
    p.recommended === p.net
      ? `${sv ? "behov" : "required"} ${fmt(p.net)}${batches}`
      : sv
        ? `behov ${fmt(p.net)} -> ${p.capped ? "begränsat av kapacitet till" : "avrundat till"} ${fmt(p.recommended)}${batches}`
        : `required ${fmt(p.net)} -> ${p.capped ? "capped by capacity to" : "rounded to"} ${fmt(p.recommended)}${batches}`;
  return `${head}; ${round}.`;
}

const fmt = (n: number) => String(Math.round(n * 10) / 10);
