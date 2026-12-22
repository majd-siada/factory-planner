// The planning rules. Pure functions only (no files, no database), so they are
// easy to test. See tests/planning.test.ts.
//
// The factory's order file has ONE SHEET PER WEEK, named by the last digit of
// the year + the week number (e.g. "250" = 2022 week 50, "301" = 2023 week 1;
// "2652" with a 2-digit year is accepted too). On each sheet:
//   - a header row with "Artikelnr" and "Artikel" (product id and name),
//   - "Inv. Jeeves": stock at the start of the week (from the ERP),
//   - for each day a block of columns:  Ordersum. | Saldo | Inv. | Plan <DAY> | customer | customer | ...
//     where "Plan <DAY>" is what the planner intends to produce that day and the
//     customer columns hold ordered cartons. The block ends at the next "Ordersum.".
// Column positions change from week to week, so everything is found by header text.

import { addDays, isoWeek, isoWeekYear, weekdayOf } from "./dates";
import type { ProductInfo } from "./products";
import type { PlanExtras } from "./register-types";

export type Cell = string | number | boolean | Date | null | undefined;

/** Default: also cover the next day's orders (gives a buffer, and Finland/Norway orders cannot be packed and shipped the same day). */
export const DEFAULT_LOOKAHEAD_DAYS = 1;

export type Line = 1 | 2 | 3 | 4;
export const LINES: Line[] = [1, 2, 3, 4];

export type Problem =
  | { kind: "sheet_missing"; sheet: string }
  | { kind: "header_missing"; sheet: string; column: string }
  | { kind: "day_missing"; sheet: string; day: number }
  | { kind: "invalid_number"; row: number; product: string; column: string; value: string }
  | { kind: "unknown_product"; product: string }
  /** Headers after a stop-word header (e.g. "Order", "Pris") that look like customers but were not read. */
  | { kind: "columns_dropped"; sheet: string; after: string; columns: string[] };

export interface ProductRef {
  id: string; // Artikelnr
  name: string;
}

export interface DayFigures {
  orders: number;
  plan: number; // what the planner wrote in "Plan <DAY>"
}

export interface ProductWeek extends ProductRef {
  startStock: number;
  /** true if "Inv. Jeeves" holds a count for this product; false = blank, so stock carries over from the previous week. */
  startStockCounted: boolean;
  days: Partial<Record<number, DayFigures>>; // key = weekday, 0 = Sunday ... 6 = Saturday
}

export interface PlanItem {
  id: string;
  product: string;
  cartons: number; // suggested production = `rounded` (whole pallets) for new plans; the unrounded need for old runs
  stock: number; // expected physical stock (on hand) at the start of the day
  orders: number; // orders that day
  ordersAhead: number; // orders in the look-ahead days
  plannerPlan: number; // what the planner already wrote for that day
  quantity: number; // what goes on the PlayPlan: `cartons`, or `orders` if quantityBasis is "orders"
  info: ProductInfo; // spec, allergen, brand ... from the product register
  explanation?: string; // plain-language reason with the numbers (English); use explainPlanItem(item, lookahead, lang) for sv/en

  // ---- the shared inventory calculation (all optional: runs made before it existed still load) ----
  /** Strategic reserve in cartons: always deducted from what is available. */
  reserve?: number;
  /** onHand - reserve - reserved (can be negative). */
  available?: number;
  /** available + incoming. */
  position?: number;
  incoming?: number;
  /** max(0, target - position), before rounding. Identical to the inventory view's netRequirement. */
  netRequirement?: number;
  /** Production = netRequirement rounded UP to whole pallets (capacity caps in whole pallets). Identical to the inventory view's `recommended`. */
  rounded?: number;
  /** rounded / palletSize (whole pallets). */
  pallets?: number;
  /** Cartons per pallet used for the rounding. */
  palletSize?: number;
  /** Where palletSize comes from: explicit setting, the register's cartonCount, or a data-derived default. */
  batchSource?: "setting" | "register" | "default";
  /** true = palletSize is a data-derived default: show "assumed, confirm". */
  assumed?: boolean;
  // numbers behind the explanation
  target?: number;
  safety?: number;
  forecast?: number; // demand over the coverage period
  forecastEstimated?: number; // part of `forecast` estimated from history
  coverageDays?: number;
  capped?: boolean; // production was capped by capacity
}

/** What the PlayPlan quantity is based on. */
export type QuantityBasis = "suggestion" | "orders";

export interface PlanResult extends PlanExtras {
  lines: { line: Line; items: PlanItem[] }[];
  totalCartons: number;
  products: ProductRef[]; // every product on the sheet, in file order
  lookaheadDays: number;
  quantityBasis?: QuantityBasis; // missing in plans made before this setting existed = "suggestion"
  problems: Problem[];
}

// ---------- reading the weekly sheet ----------

/** Accepted sheet names for the week containing `date`, preferred first: ["652", "2652"] for 2026 week 52. */
export function weekSheetNames(date: string): string[] {
  const year = isoWeekYear(date);
  const week = String(isoWeek(date)).padStart(2, "0");
  return [`${year % 10}${week}`, `${String(year % 100).padStart(2, "0")}${week}`];
}

const DAY_PREFIXES: [RegExp, number][] = [
  [/^m[åa]n/, 1],
  [/^tis/, 2],
  [/^ons/, 3],
  [/^tor/, 4],
  [/^fre/, 5],
  [/^l[öo]r/, 6],
  [/^s[öo]n/, 0],
];

const norm = (v: Cell) => (v === null || v === undefined ? "" : String(v).trim());
const lower = (v: Cell) => norm(v).toLowerCase();

/** "Plan MÅN" -> 1, "Plan Tis" -> 2 ... ; anything else -> null */
export function planHeaderDay(header: Cell): number | null {
  const m = /^plan\s+(.+)$/.exec(lower(header));
  if (!m) return null;
  for (const [re, day] of DAY_PREFIXES) if (re.test(m[1])) return day;
  return null;
}

/** Read a cell as cartons. Empty -> 0. Returns null if it is not a number >= 0. */
export function parseCartons(v: Cell): number | null {
  if (v === null || v === undefined) return 0;
  if (typeof v === "string") {
    const s = v.trim().replace(/\s/g, "").replace(",", ".");
    if (s === "") return 0;
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    return Number(s);
  }
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return v;
  return null;
}

/** Headers right of the last day block that are not customers: weekly totals, prices, kg figures.
 *  Whole-word matches only, so a customer called "Prisma" or "Totalt Mat" is still a customer. */
const NON_CUSTOMER_HEADER = /^(order|ordersum(ma)?\.?|total(t)?|tot\.?|summa|sum|utpris|pris|pris\/?kg|prislista|kg|kg\/(kartong|dfp|st)|vikt|vikt\/(kartong|dfp)|saldo( \w+)?|inv\.?( \w+)?|plan( \w+)?|v[äa]rde|cd)$/i;

export function parseWeekSheet(sheetName: string, rows: Cell[][]): { products: ProductWeek[]; problems: Problem[] } {
  const problems: Problem[] = [];
  const headerIndex = rows.findIndex((r) => r.some((c) => lower(c) === "artikelnr"));
  if (headerIndex === -1) return { products: [], problems: [{ kind: "header_missing", sheet: sheetName, column: "Artikelnr" }] };
  const header = rows[headerIndex];
  const find = (test: (h: string) => boolean) => header.findIndex((c) => test(lower(c)));

  const idCol = find((h) => h === "artikelnr");
  const nameCol = find((h) => h === "artikel");
  const stockCol = find((h) => /^inv\.?\s*jeeves/.test(h));
  if (nameCol === -1) problems.push({ kind: "header_missing", sheet: sheetName, column: "Artikel" });
  if (stockCol === -1) problems.push({ kind: "header_missing", sheet: sheetName, column: "Inv. Jeeves" });
  if (nameCol === -1) return { products: [], problems };

  // Day blocks: from each "Plan <DAY>" column, customers run until the next "Ordersum." column.
  // The last block has no closing "Ordersum.", so it runs to the end of the header row, but
  // stops at the first column that is not a customer (weekly total, price or kg columns) or
  // at a gap of two empty header cells.
  const blocks: { day: number; planCol: number; customerCols: number[] }[] = [];
  header.forEach((h, col) => {
    const day = planHeaderDay(h);
    if (day === null) return;
    const end = header.findIndex((c, i) => i > col && lower(c).startsWith("ordersum"));
    const customerCols: number[] = [];
    if (end !== -1) {
      for (let i = col + 1; i < end; i++) if (norm(header[i]) !== "") customerCols.push(i);
    } else {
      let gap = 0;
      for (let i = col + 1; i < header.length; i++) {
        const h2 = norm(header[i]);
        if (h2 === "") {
          if (++gap >= 2) break;
          continue;
        }
        gap = 0;
        if (NON_CUSTOMER_HEADER.test(h2) || planHeaderDay(h2) !== null) {
          const dropped = header.slice(i + 1).map(norm).filter((x) => x !== "" && !NON_CUSTOMER_HEADER.test(x) && planHeaderDay(x) === null);
          if (dropped.length > 0) problems.push({ kind: "columns_dropped", sheet: sheetName, after: h2, columns: dropped.slice(0, 8) });
          break;
        }
        customerCols.push(i);
      }
    }
    blocks.push({ day, planCol: col, customerCols });
  });

  const products: ProductWeek[] = [];
  rows.slice(headerIndex + 1).forEach((row, offset) => {
    const id = norm(row[idCol]);
    const name = norm(row[nameCol]);
    if (id === "" || name === "") return; // notes and total rows have no article number
    const rowNumber = headerIndex + offset + 2; // as shown in Excel (1-based)
    const read = (col: number): number => {
      const n = parseCartons(row[col]);
      if (n === null) {
        problems.push({ kind: "invalid_number", row: rowNumber, product: name, column: norm(header[col]), value: norm(row[col]) });
        return 0;
      }
      return n;
    };
    const days: ProductWeek["days"] = {};
    for (const b of blocks) {
      days[b.day] = { plan: read(b.planCol), orders: b.customerCols.reduce((s, c) => s + read(c), 0) };
    }
    const counted = stockCol !== -1 && norm(row[stockCol]) !== "";
    products.push({ id, name, startStock: stockCol === -1 ? 0 : read(stockCol), startStockCounted: counted, days });
  });
  return { products, problems };
}

// ---------- the suggestion rule ----------

/** Monday-first position in the week: Mon = 0 ... Sun = 6. */
const position = (weekday: number) => (weekday + 6) % 7;
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** The same product on the following / previous week's sheet, and what was really produced. */
export interface SuggestContext {
  nextWeek?: ProductWeek;
  /** Actual production per weekday of this week. Replaces the planner's "Plan" for earlier days. */
  produced?: Partial<Record<number, number>>;
}

/** Stock at the end of a week: start + (plan - orders) over every day (the sheet's last Saldo). */
export function weekEndStock(p: ProductWeek): number {
  return p.startStock + WEEK_ORDER.reduce((s, d) => s + (p.days[d]?.plan ?? 0) - (p.days[d]?.orders ?? 0), 0);
}

/** Start stock of a week: the "Inv. Jeeves" count if there is one, otherwise carried over from the previous week. */
export function startStockOf(p: ProductWeek, previous?: ProductWeek): number {
  if (p.startStockCounted || !previous) return p.startStock;
  return weekEndStock(previous);
}

/**
 * Suggested production for one product on `weekday`:
 *
 *   expected stock = start stock + (production - orders) for each earlier day this week
 *   need           = orders that day + orders in the next `lookaheadDays` days
 *                    (continuing on next week's sheet after Sunday)
 *   suggestion     = need - expected stock, never below 0
 *
 * "production" for an earlier day is the actual production if it was recorded
 * (ctx.produced), otherwise the planner's "Plan" number.
 */
export function suggest(p: ProductWeek, weekday: number, lookaheadDays: number, ctx: SuggestContext = {}): Omit<PlanItem, "id" | "product" | "quantity" | "info"> {
  const pos = position(weekday);
  let stock = p.startStock;
  for (const d of WEEK_ORDER.slice(0, pos)) stock += (ctx.produced?.[d] ?? p.days[d]?.plan ?? 0) - (p.days[d]?.orders ?? 0);
  const orders = p.days[weekday]?.orders ?? 0;
  let ordersAhead = 0;
  for (let i = pos + 1; i <= pos + lookaheadDays; i++) {
    ordersAhead += i < 7 ? (p.days[WEEK_ORDER[i]]?.orders ?? 0) : (ctx.nextWeek?.days[WEEK_ORDER[i - 7]]?.orders ?? 0);
  }
  const cartons = Math.max(0, Math.ceil(orders + ordersAhead - stock));
  return { cartons, stock, orders, ordersAhead, plannerPlan: p.days[weekday]?.plan ?? 0 };
}

/** Start stock of a week: its own count, else roll forward from the nearest earlier week that has a count
 *  (`earlier[0]` = the week before, `earlier[1]` = two weeks before ...). A gap in the sheets stops the walk. */
export function carriedStart(week: ProductWeek, earlier: (ProductWeek | undefined)[]): number {
  if (week.startStockCounted) return week.startStock;
  let n = 0;
  while (n < earlier.length && earlier[n] && !earlier[n]!.startStockCounted) n++;
  if (!earlier[n]) return n === 0 ? week.startStock : weekChainEnd(earlier.slice(0, n));
  return weekChainEnd(earlier.slice(0, n + 1));
}

/** End stock after rolling through weeks given nearest-first; the last one's start stock is the base. */
function weekChainEnd(weeksNearestFirst: (ProductWeek | undefined)[]): number {
  let stock = 0;
  for (const w of [...weeksNearestFirst].reverse()) {
    if (!w) continue;
    stock = (w.startStockCounted ? w.startStock : stock) + WEEK_ORDER.reduce((s, d) => s + (w.days[d]?.plan ?? 0) - (w.days[d]?.orders ?? 0), 0);
  }
  return stock;
}

/** One line with the numbers behind a suggestion, in the UI language. The plan stores English; the UI calls this with its own language. */
export function explainSuggestion(s: { cartons: number; stock: number; orders: number; ordersAhead: number }, lookaheadDays: number, lang: "en" | "sv" = "en"): string {
  const sv = lang === "sv";
  const ahead = lookaheadDays > 0 ? (sv ? ` + kommande ${lookaheadDays} ${lookaheadDays === 1 ? "dag" : "dagar"} ${s.ordersAhead}` : ` + next ${lookaheadDays} day${lookaheadDays === 1 ? "" : "s"} ${s.ordersAhead}`) : "";
  return sv
    ? `Förväntat lager ${s.stock}; order idag ${s.orders}${ahead}; behov ${s.orders + s.ordersAhead} - ${s.stock} = ${s.cartons}.`
    : `Expected stock ${s.stock}; orders today ${s.orders}${ahead}; need ${s.orders + s.ordersAhead} - ${s.stock} = ${s.cartons}.`;
}

/** Full rule: pick the week's sheet, read it, suggest production for `planDate`, group by line.
 *  `infoFor` gives the product's register entry (its line, allergen ...).
 *  The next week's sheet is read for the look-ahead and the previous week's for the stock carried
 *  over; `actualProduction(productId, date)` gives recorded production for earlier days. */
export function planForDate(
  sheets: { name: string; rows: Cell[][] }[],
  planDate: string,
  infoFor: (p: ProductRef) => ProductInfo,
  lookaheadDays: number,
  quantityBasis: QuantityBasis = "suggestion",
  actualProduction?: (productId: string, date: string) => number | undefined,
): PlanResult {
  const sheetName = weekSheetNames(planDate)[0];
  const sheet = findWeekSheet(sheets, planDate);
  const empty = { lines: LINES.map((line) => ({ line, items: [] })), totalCartons: 0, products: [], lookaheadDays, quantityBasis };
  if (!sheet) return { ...empty, problems: [{ kind: "sheet_missing", sheet: sheetName }] };

  const parsed = parseWeekSheet(sheet.name, sheet.rows);
  const problems = [...parsed.problems];
  const weekday = weekdayOf(planDate);
  const dayInFile = parsed.products.some((p) => p.days[weekday] !== undefined);
  if (parsed.products.length > 0 && !dayInFile && weekday >= 1 && weekday <= 5) {
    problems.push({ kind: "day_missing", sheet: sheet.name, day: weekday });
  }

  // Neighbouring weeks: look-ahead after Sunday and stock carried over from the week before.
  const pos = position(weekday);
  const neighbour = (offsetDays: number) => {
    const found = findWeekSheet(sheets, addDays(planDate, offsetDays));
    return found ? new Map(parseWeekSheet(found.name, found.rows).products.map((p) => [p.id, p])) : undefined;
  };
  const nextWeek = neighbour(7);
  // Earlier weeks, nearest first (up to 8): stock carries through weeks that have no count.
  const earlier = Array.from({ length: 8 }, (_, i) => neighbour(-7 * (i + 1)));

  const lines = LINES.map((line) => ({ line, items: [] as PlanItem[] }));
  for (const week of parsed.products) {
    const p = { ...week, startStock: carriedStart(week, earlier.map((m) => m?.get(week.id))) };
    const produced: Partial<Record<number, number>> = {};
    if (actualProduction) {
      for (const d of WEEK_ORDER.slice(0, pos)) {
        const actual = actualProduction(p.id, addDays(planDate, position(d) - pos));
        if (actual !== undefined) produced[d] = actual;
      }
    }
    const s = suggest(p, weekday, lookaheadDays, { nextWeek: nextWeek?.get(p.id), produced });
    // Only products to produce go on the plan (like the factory's PlayPlan).
    const quantity = quantityBasis === "orders" ? s.orders : s.cartons;
    if (quantity === 0) continue;
    const info = infoFor(p);
    if (!info.line) {
      problems.push({ kind: "unknown_product", product: `${p.name} (${p.id})` });
      continue;
    }
    lines[info.line - 1].items.push({ id: p.id, product: p.name, ...s, quantity, info, explanation: explainSuggestion(s, lookaheadDays) });
  }

  return {
    lines,
    totalCartons: lines.reduce((sum, l) => sum + l.items.reduce((t, i) => t + i.quantity, 0), 0),
    products: parsed.products.map(({ id, name }) => ({ id, name })),
    lookaheadDays,
    quantityBasis,
    problems,
  };
}

/** The sheet for the week containing `date`, if the workbook has it. */
export function findWeekSheet<T extends { name: string }>(sheets: T[], date: string): T | undefined {
  const names = weekSheetNames(date);
  return sheets.find((s) => names.includes(s.name.trim()));
}

/**
 * Pre-selects a line from the product name. Matches the file's own groups
 * (HUM&röror, FAL, Vitlök). Only a suggestion: the planner confirms it,
 * except in the trial where nothing is saved.
 */
export function suggestLine(product: string): Line | undefined {
  const p = product.toLowerCase();
  if (/(ompack|repack)/.test(p)) return 4;
  if (/(falafel|burgare|borgare|smet|ärtröra fryst)/.test(p)) return 2;
  if (/toum/.test(p)) return 1; // garlic sauce, but made on the hummus line (factory's PlayPlan)
  if (/vitlök pressad/.test(p)) return 2; // garlic is made with the falafel (line 2)
  if (/(sås|sauce|dressing|vinaigrette)/.test(p)) return 3;
  if (/(hummus|hum |röra|gucamole|guacamole|tapenade)/.test(p)) return 1;
  return undefined;
}
