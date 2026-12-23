// Learning how the planner builds stock (pure, browser-safe): per product the share of production runs that start at zero stock,
// how many order-days of demand the stock after production covers, and what share of next week's orders is held after Friday's production.
// Uses the workbook's day convention (saldo.ts): a run is a day with Plan > 0; it "starts at zero stock" when the saldo (after the day's orders,
// before its own production) is zero or below.
import { addDays } from "./dates";
import { percentile } from "./inventory";
import type { ProductWeek } from "./planning";
import { saldoSeries } from "./saldo";

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export interface BuildStats {
  /** Production runs (days with Plan > 0) and how many started at zero stock. */
  runs: number;
  runsAtZeroStock: number;
  /** Order-days (orders > 0) per weekday present (Mon-Fri) and the average orders on an order-day: the volume and order frequency. */
  orderDayShare: number;
  avgOrdersPerOrderDay: number;
  /** Per run: order-days of the following demand that the stock after production covers (a fraction for the last one). */
  coverDays: number[];
  /** Per run: CALENDAR days of the following demand that the stock after the day's orders, BEFORE its production, still covered (what the planner let run down to). */
  coverBefore: number[];
  /** Per Friday with production: stock after production / next week's orders (Mon-Sun). */
  fridayShares: number[];
}

/** How many order-days a stock covers, walking forward from `after` through the actual orders (at most `horizon` days). */
function coverOf(stock: number, after: string, ordersBy: Map<string, number>, horizon = 21): number {
  let left = Math.max(0, stock);
  let covered = 0;
  for (let k = 1; k <= horizon; k++) {
    const o = ordersBy.get(addDays(after, k)) ?? 0;
    if (o <= 0) continue;
    if (left >= o) {
      left -= o;
      covered += 1;
    } else {
      covered += left / o;
      break;
    }
  }
  return covered;
}

/** Like coverOf but in CALENDAR days (a day without orders still counts): how many days the stock lasts. For the produce trigger. */
function coverOfCalendar(stock: number, after: string, ordersBy: Map<string, number>, horizon = 14): number {
  let left = Math.max(0, stock);
  let covered = 0;
  for (let k = 1; k <= horizon; k++) {
    const o = ordersBy.get(addDays(after, k)) ?? 0;
    if (left >= o) {
      left -= o;
      covered += 1;
    } else {
      covered += o > 0 ? left / o : 0;
      break;
    }
  }
  return covered;
}

/** `weeks` are the product's weeks in chronological order; `mondays[i]` is the Monday of weeks[i]. */
export function buildStatsOf(weeks: ProductWeek[], mondays: string[]): BuildStats {
  const points: { date: string; wd: number; orders: number; plan: number; saldo: number; end: number }[] = [];
  let carried = 0;
  weeks.forEach((w, i) => {
    const days = DAY_ORDER.filter((d) => w.days[d]);
    const series = saldoSeries(days.map((d) => ({ orders: w.days[d]!.orders, plan: w.days[d]!.plan, cell: w.days[d]!.saldoCell })), i === 0 ? w.startStock : carried);
    series.forEach((p, k) => points.push({ date: addDays(mondays[i], (days[k] + 6) % 7), wd: days[k], orders: p.orders, plan: p.plan, saldo: p.saldo, end: p.end }));
    if (series.length > 0) carried = series[series.length - 1].end;
  });
  const ordersBy = new Map(points.map((p) => [p.date, p.orders]));
  const runs = points.filter((p) => p.plan > 0);
  const weekdays = points.filter((p) => p.wd >= 1 && p.wd <= 5);
  const orderDays = weekdays.filter((p) => p.orders > 0);
  const fridayShares: number[] = [];
  for (const r of runs) {
    if (r.wd !== 5) continue;
    let nextWeek = 0;
    for (let k = 3; k <= 9; k++) nextWeek += ordersBy.get(addDays(r.date, k)) ?? 0;
    if (nextWeek > 0) fridayShares.push(Math.max(0, r.end / nextWeek));
  }
  return {
    runs: runs.length,
    runsAtZeroStock: runs.filter((r) => r.saldo <= 0).length,
    orderDayShare: weekdays.length === 0 ? 0 : orderDays.length / weekdays.length,
    avgOrdersPerOrderDay: orderDays.length === 0 ? 0 : orderDays.reduce((s, p) => s + p.orders, 0) / orderDays.length,
    coverDays: runs.map((r) => coverOf(r.end, r.date, ordersBy)),
    coverBefore: runs.map((r) => coverOfCalendar(r.saldo, r.date, ordersBy)),
    fridayShares,
  };
}

export const medianOfNumbers = (v: number[]): number | null => percentile(v, 0.5);
export const roundHalf = (x: number) => Math.round(x * 2) / 2;
