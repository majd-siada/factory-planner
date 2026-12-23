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

import type { BuildSettings } from "./stock-build";
import type { BuildExplanation } from "./stock-build-types";
import { explainBuild } from "./stock-build";
import { explainFinal } from "./final-quantities";
import { addDays, isoWeek, isoWeekYear, weekdayOf } from "./dates";
import type { ProductInfo } from "./products";
import type { ColumnMap, ColumnMapField } from "./column-map";
import { computeInventory, type LearnedParams } from "./inventory-model";
import { explainFill } from "./capacity";
import { HINKAR_LINE, isHinkarName } from "./lines";
import { explain, type Movement, type ProductParams } from "./inventory";
import type { PlanExtras } from "./register-types";
import type { Adjustment, PlanPpicExtras } from "./settings-types";

export type Cell = string | number | boolean | Date | null | undefined;

/** Default: also cover the next day's orders (gives a buffer, and Finland/Norway orders cannot be packed and shipped the same day). */
export const DEFAULT_LOOKAHEAD_DAYS = 1;

export type Line = 1 | 2 | 3 | 4 | 5; // 5 = Hinkar (see lines.ts)
export const LINES: Line[] = [1, 2, 3, 4, 5];

export type Problem =
  | { kind: "sheet_missing"; sheet: string }
  | { kind: "header_missing"; sheet: string; column: string }
  | { kind: "day_missing"; sheet: string; day: number }
  | { kind: "invalid_number"; row: number; product: string; column: string; value: string }
  | { kind: "unknown_product"; product: string }
  /** Headers after a stop-word header (e.g. "Order", "Pris") that look like customers but were not read. */
  /** The same article number is on two rows of the sheet: only the first is planned. */
  | { kind: "duplicate_product"; sheet: string; product: string }
  /** "Inv. Jeeves" holds a count that differs from the stock carried over from the previous week: warning only, the carried stock is used. */
  | { kind: "count_differs"; sheet: string; row: number; product: string; count: number; carried: number }
  /** A manual column mapping (columnMap) names a column this sheet does not have: warning only, the plan is still made. */
  | { kind: "column_map_unmatched"; sheet: string; field: ColumnMapField; value: string }
  | { kind: "columns_dropped"; sheet: string; after: string; columns: string[] };

export interface ProductRef {
  id: string; // Artikelnr
  name: string;
}

export interface DayFigures {
  orders: number;
  plan: number; // what the planner wrote in "Plan <DAY>"
  /** The sheet's own Saldo cell of the day (stock after the day's orders, before its production). Only present when the sheet's Saldo column is TRUSTED (see parseWeekSheet). */
  saldo?: number;
}

export interface ProductWeek extends ProductRef {
  startStock: number;
  /** true if "Inv. Jeeves" holds a count for this product; false = blank, so stock carries over from the previous week. */
  startStockCounted: boolean;
  /** The sheet row of the product (as shown in Excel). */
  row?: number;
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
  batchSource?: "setting" | "register" | "learned" | "default";
  /** true = palletSize is a data-derived default: show "assumed, confirm". */
  assumed?: boolean;
  // numbers behind the explanation
  target?: number;
  safety?: number;
  forecast?: number; // demand over the coverage period
  forecastEstimated?: number; // part of `forecast` estimated from history
  forecastConfirmed?: number; // confirmed (order-based) part of `forecast`: forecast = forecastConfirmed + forecastEstimated
  coverageDays?: number;
  capped?: boolean; // production was capped by capacity
  /** First date the projected stock goes below zero if nothing more is made (null = none in the horizon). Used to order work by urgency. */
  shortageDate?: string | null;
  // ---- final plan override (see FinalQuantity in settings-types.ts; all optional, only present when an override exists) ----
  /** The engine's quantity for this product and date (what `quantity` was before the override). NEVER changed by an override. */
  suggested?: number;
  /** The planner's final quantity (= `quantity` when overridden). */
  finalQuantity?: number;
  /** true = `quantity` is the planner's final quantity, not the engine's suggestion. */
  overridden?: boolean;
  /** finalQuantity - suggested (signed cartons). */
  difference?: number;
  /** finalQuantity / palletSize (fractional pallets; the final quantity need not be a whole pallet). */
  finalPallets?: number;
  /** Stock building (make to stock / make to order): how the quantity was found. Optional: old runs load. */
  build?: BuildExplanation;
  /** true = the planner explicitly added this product from the fill suggestions (a shiftMoves entry for it): one whole pallet. */
  addedFromSuggestion?: boolean;
  /** Set to "orders" when `quantity` is the day's orders (setting) instead of the calculated production. */
  quantityBasis?: QuantityBasis;
  /** Labels of the manual forecast adjustments that changed this product's forecast, e.g. "+20% promotion". */
  adjustments?: string[];
}

/** What the PlayPlan quantity is based on. */
export type QuantityBasis = "suggestion" | "orders";

export interface PlanResult extends PlanExtras, PlanPpicExtras {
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
const NON_CUSTOMER_HEADER = /^(antal|order|order\s*total(t)?\.?|total(t)?\s*order|ordersum(ma)?\.?|total(t)?|tot\.?|summa|sum|utpris|pris|pris\/?kg|prislista|kg|kg\/(kartong|dfp|st)|vikt|vikt\/(kartong|dfp)|saldo( \w+)?|inv\.?( \w+)?|plan( \w+)?|v[äa]rde|cd)$/i;

/** Where the trailing block of price / sum / weight columns starts (right of the weekly "Order" total). Customers never come after it. */
const TRAILING_BLOCK_START = /^(utpris|ny\s*pris|pris|summa|sum|kg|anm\w*)\b/i;

/** The columns of one day block of a week sheet (for diagnostics and tests; the parser reads the same). */
export interface DayBlock {
  day: number;
  planCol: number;
  /** The "Ordersum." column of the day (just before "Saldo" / "Plan <day>"), -1 when there is none. */
  ordersumCol: number;
  saldoCol: number;
  customerCols: number[];
}

export function parseWeekSheet(sheetName: string, rows: Cell[][], columnMap?: ColumnMap): { products: ProductWeek[]; problems: Problem[]; blocks?: DayBlock[]; headerIndex?: number } {
  const problems: Problem[] = [];
  let headerIndex = rows.findIndex((r) => r.some((c) => lower(c) === "artikelnr"));
  // Without an "Artikelnr" header the manual mapping can still find the header row: the row with a day header or a mapped header text.
  if (headerIndex === -1 && columnMap && Object.keys(columnMap).length > 0) {
    const texts = Object.values(columnMap).filter((v): v is string => typeof v === "string").map((v) => v.toLowerCase());
    headerIndex = rows.findIndex((r) => r.some((c) => planHeaderDay(c) !== null || texts.includes(lower(c))));
  }
  if (headerIndex === -1) return { products: [], problems: [{ kind: "header_missing", sheet: sheetName, column: "Artikelnr" }] };
  const header = rows[headerIndex];
  const find = (test: (h: string) => boolean) => header.findIndex((c) => test(lower(c)));

  // Automatic detection by header text is the default and wins; the manual map is used only where it finds nothing.
  const unmatched = new Set<ColumnMapField>();
  const mapped = (field: ColumnMapField, auto: number): number => {
    if (auto !== -1) return auto;
    const m = columnMap?.[field];
    if (m === undefined) return -1;
    const index = typeof m === "number" ? (m < header.length ? m : -1) : header.findIndex((c) => lower(c) === m.toLowerCase());
    if (index === -1) {
      unmatched.add(field);
      problems.push({ kind: "column_map_unmatched", sheet: sheetName, field, value: String(m) });
    }
    return index;
  };
  // Two "Artikelnr" columns (the real sheets: a text label first, the numeric article number second): the one holding the most numbers wins; a tie keeps the first.
  const idCandidates = header.flatMap((c, i) => (lower(c) === "artikelnr" ? [i] : []));
  const numericIds = (col: number) => rows.slice(headerIndex + 1).filter((r) => /^\d+$/.test(norm(r[col]))).length;
  const autoId = idCandidates.length > 1 ? idCandidates.reduce((best, col) => (numericIds(col) > numericIds(best) ? col : best)) : (idCandidates[0] ?? -1);
  const idCol = mapped("id", autoId);
  const nameCol = mapped("name", find((h) => h === "artikel"));
  const stockCol = mapped("stock", find((h) => /^inv\.?\s*jeeves/.test(h)));
  if (idCol === -1) return { products: [], problems: unmatched.has("id") ? problems : [{ kind: "header_missing", sheet: sheetName, column: "Artikelnr" }, ...problems] };
  if (nameCol === -1 && !unmatched.has("name")) problems.push({ kind: "header_missing", sheet: sheetName, column: "Artikel" });
  if (stockCol === -1 && !unmatched.has("stock")) problems.push({ kind: "header_missing", sheet: sheetName, column: "Inv. Jeeves" });
  if (nameCol === -1) return { products: [], problems };

  // Day blocks: from each "Plan <DAY>" column, customers run until the next "Ordersum." column.
  // The last block has no closing "Ordersum.", so it runs to the end of the header row, but
  // stops at the first column that is not a customer (weekly total, price or kg columns) or
  // at a gap of two empty header cells.
  const blocks: DayBlock[] = [];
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
          // Only customer-looking columns BEFORE the trailing price / sum / weight block count: once a price-like header
          // (Utpris, Ny pris ..., Summa, Kg, Anm...) starts, everything after it is that block (the real file has 8 such columns).
          // A column also has to hold numbers, otherwise nothing was dropped.
          const dropped: string[] = [];
          for (let j = i + 1; j < header.length; j++) {
            const hj = norm(header[j]);
            if (hj === "") continue;
            if (TRAILING_BLOCK_START.test(hj)) break;
            if (NON_CUSTOMER_HEADER.test(hj) || planHeaderDay(hj) !== null) continue;
            const hasNumbers = rows.slice(headerIndex + 1).some((r) => norm(r[idCol]) !== "" && (parseCartons(r[j]) ?? 0) > 0);
            if (hasNumbers) dropped.push(hj);
          }
          if (dropped.length > 0) problems.push({ kind: "columns_dropped", sheet: sheetName, after: h2, columns: dropped.slice(0, 8) });
          break;
        }
        customerCols.push(i);
      }
    }
    // The block's own "Saldo" column sits just before "Plan <day>" (Ordersum. | Saldo | Inv. | Plan <day>)
    let saldoCol = -1;
    for (let k = col - 1; k >= Math.max(0, col - 3) && saldoCol === -1; k--) if (/^saldo$/.test(lower(header[k]))) saldoCol = k;
    let ordersumCol = -1;
    for (let k = col - 1; k >= Math.max(0, col - 4) && ordersumCol === -1; k--) if (lower(header[k]).startsWith("ordersum")) ordersumCol = k;
    blocks.push({ day, planCol: col, ordersumCol, saldoCol, customerCols });
  });

  const products: ProductWeek[] = [];
  const saldoCells: Partial<Record<number, number>>[] = [];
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
    const cells: Partial<Record<number, number>> = {};
    for (const b of blocks) {
      days[b.day] = { plan: read(b.planCol), orders: b.customerCols.reduce((s, c) => s + read(c), 0) };
      if (b.saldoCol !== -1) {
        const raw = row[b.saldoCol];
        const v = typeof raw === "number" ? raw : typeof raw === "string" && /^-?\d+([.,]\d+)?$/.test(raw.trim()) ? Number(raw.trim().replace(",", ".")) : undefined;
        if (v !== undefined && Number.isFinite(v)) cells[b.day] = v;
      }
    }
    saldoCells.push(cells);
    // A 0 in "Inv. Jeeves" is a filler, not a count: in the real file 92 % of the Monday cells with a value are 0 while the sheet's own Saldo follows the carried stock
    // (the previous week's last Saldo + its Plan). So only a NON-ZERO value restarts the stock from a count; 0 (like blank) carries the stock over.
    const startStock = stockCol === -1 ? 0 : read(stockCol);
    const counted = stockCol !== -1 && norm(row[stockCol]) !== "" && startStock !== 0;
    products.push({ id, name, startStock, startStockCounted: counted, row: rowNumber, days });
  });
  trustSaldoCells(products, saldoCells);
  return { products, problems, blocks, headerIndex };
}

/** The sheet\'s own Saldo cells are used only when they follow the day convention (Saldo(D) = Saldo(D-1) + Plan(D-1) - Orders(D)) on at least 90 % of at least 20
 *  informative day transitions (all-zero ones prove nothing): then they ARE the planner\'s book stock (opening stock of the week and the actual trajectory). A sheet whose Saldo column is empty, zeros or
 *  anything else is ignored (the stock is then carried / counted as before). */
function trustSaldoCells(products: ProductWeek[], cells: Partial<Record<number, number>>[]): void {
  const order = [1, 2, 3, 4, 5, 6, 0];
  let total = 0;
  let consistent = 0;
  products.forEach((p, i) => {
    const days = order.filter((d) => p.days[d] !== undefined && cells[i][d] !== undefined);
    for (let k = 1; k < days.length; k++) {
      const prev = days[k - 1];
      const cur = days[k];
      if (order.indexOf(cur) !== order.indexOf(prev) + 1) continue; // consecutive days only
      const expected = cells[i][prev]! + p.days[prev]!.plan - p.days[cur]!.orders;
      if (expected === 0 && cells[i][cur] === 0 && cells[i][prev] === 0) continue; // an all-zero transition proves nothing (a filler column is consistent with itself)
      total++;
      if (Math.abs(cells[i][cur]! - expected) <= 0.5) consistent++;
    }
  });
  if (total < 20 || consistent / total < 0.9) return;
  products.forEach((p, i) => {
    for (const d of order) if (cells[i][d] !== undefined && p.days[d]) p.days[d]!.saldo = cells[i][d];
    const first = order.find((d) => p.days[d]?.saldo !== undefined);
    if (first === 1) {
      p.startStock = p.days[1]!.saldo! + p.days[1]!.orders; // Monday: the stock the week starts with
      p.startStockCounted = true;
    }
  });
}

// ---------- the suggestion rule ----------

/** Monday-first position in the week: Mon = 0 ... Sun = 6. */
const position = (weekday: number) => (weekday + 6) % 7;
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Stock at the end of a week: start + (plan - orders) over every day (the sheet's last Saldo). */
export function weekEndStock(p: ProductWeek): number {
  return p.startStock + WEEK_ORDER.reduce((s, d) => s + (p.days[d]?.plan ?? 0) - (p.days[d]?.orders ?? 0), 0);
}

/** Start stock of a week: the "Inv. Jeeves" count if there is one, otherwise carried over from the previous week. */
export function startStockOf(p: ProductWeek, previous?: ProductWeek): number {
  // The stock is CARRIED from the previous week whenever there is one; "Inv. Jeeves" opens only the first week (nothing to carry from).
  if (!previous) return p.startStock;
  return weekEndStock(previous);
}

/** One line with the numbers behind a suggestion, in the UI language. The plan stores English; the UI calls this with its own language. */
export function explainSuggestion(s: { cartons: number; stock: number; orders: number; ordersAhead: number }, lookaheadDays: number, lang: "en" | "sv" = "en"): string {
  const sv = lang === "sv";
  const ahead = lookaheadDays > 0 ? (sv ? ` + kommande ${lookaheadDays} ${lookaheadDays === 1 ? "dag" : "dagar"} ${s.ordersAhead}` : ` + next ${lookaheadDays} day${lookaheadDays === 1 ? "" : "s"} ${s.ordersAhead}`) : "";
  return sv
    ? `Förväntat lager ${s.stock}; order idag ${s.orders}${ahead}; behov ${s.orders + s.ordersAhead} - ${s.stock} = ${s.cartons}.`
    : `Expected stock ${s.stock}; orders today ${s.orders}${ahead}; need ${s.orders + s.ordersAhead} - ${s.stock} = ${s.cartons}.`;
}

/** What the shared inventory calculation needs besides the sheets (all optional: the trial has no database). */
export interface PlanInventoryData {
  /** Recorded movements (counts, production completions, receipts ...). Recorded production replaces the planner's Plan. */
  movements?: Movement[];
  /** Saved product parameters (safety, batch size, capacity, reserve ...) by article number. */
  params?: Record<string, ProductParams>;
  /** The register's cartons per pallet by article number: production is rounded UP to whole pallets of this size. */
  cartonCounts?: Record<string, number>;
  /** Learned / accepted parameters from the history (precedence in inventory-model.ts). */
  learnedParams?: LearnedParams;
  /** Stock building per product (see stock-build.ts). */
  buildSettings?: BuildSettings;
  /** Manual forecast adjustments (the browser's settings): the same ones the inventory view uses. */
  adjustments?: Adjustment[];
  /** Manual column mapping for sheets whose headers are not found automatically (see column-map.ts). */
  columnMap?: ColumnMap;
}

/**
 * Full rule: pick the week's sheet, read it, work out the production for `planDate`, group by line.
 * The numbers come from the SAME calculation as the inventory view (computeInventory): available = on hand - reserve
 * - reserved, position = available + incoming, net = max(0, target - position), production = net rounded UP to whole
 * pallets (capacity caps in whole pallets). `lookaheadDays` N means a coverage of N + 1 days.
 * `infoFor` gives the product's register entry (its line, allergen ...).
 */
export function planForDate(
  sheets: { name: string; rows: Cell[][] }[],
  planDate: string,
  infoFor: (p: ProductRef) => ProductInfo,
  lookaheadDays: number,
  quantityBasis: QuantityBasis = "suggestion",
  inventory: PlanInventoryData = {},
): PlanResult {
  return planForDateDetailed(sheets, planDate, infoFor, lookaheadDays, quantityBasis, inventory).result;
}

/** planForDate plus the products that are NOT on the plan (quantity 0, with their calculation): the pool for fill suggestions. */
export function planForDateDetailed(
  sheets: { name: string; rows: Cell[][] }[],
  planDate: string,
  infoFor: (p: ProductRef) => ProductInfo,
  lookaheadDays: number,
  quantityBasis: QuantityBasis = "suggestion",
  inventory: PlanInventoryData = {},
): { result: PlanResult; candidates: PlanItem[] } {
  const sheetName = weekSheetNames(planDate)[0];
  const sheet = findWeekSheet(sheets, planDate);
  const empty = { lines: LINES.map((line) => ({ line, items: [] })), totalCartons: 0, products: [], lookaheadDays, quantityBasis };
  if (!sheet) return { result: { ...empty, problems: [{ kind: "sheet_missing", sheet: sheetName }] }, candidates: [] };

  const parsed = parseWeekSheet(sheet.name, sheet.rows, inventory.columnMap);
  const problems = [...parsed.problems];
  const weekday = weekdayOf(planDate);
  const dayInFile = parsed.products.some((p) => p.days[weekday] !== undefined);
  if (parsed.products.length > 0 && !dayInFile && weekday >= 1 && weekday <= 5) {
    problems.push({ kind: "day_missing", sheet: sheet.name, day: weekday });
  }

  const lineOf = new Map(parsed.products.map((p) => [p.id, infoFor(p).line ?? null]));
  const infoByProduct = (id: string) => lineOf.get(id) ?? null;
  const calc = computeInventory({
    sheets,
    date: planDate,
    movements: inventory.movements ?? [],
    params: inventory.params ?? {},
    defaultCoverageDays: lookaheadDays + 1,
    horizonDays: 1,
    cartonCounts: inventory.cartonCounts,
    learnedParams: inventory.learnedParams,
    buildSettings: inventory.buildSettings,
    adjustments: inventory.adjustments,
    columnMap: inventory.columnMap,
    lineFor: (id) => infoByProduct(id),
    lang: "en",
  });
  const byId = new Map(calc.items.map((i) => [i.id, i]));
  // A count in "Inv. Jeeves" that differs from the stock carried over from last week is a warning (never blocking): the carried stock is used.
  for (const i of calc.items) if (i.countCheck && problems.length < 500) problems.push({ kind: "count_differs", sheet: sheet.name, row: i.countCheck.row, product: i.name, count: i.countCheck.count, carried: i.countCheck.carried });

  const lines = LINES.map((line) => ({ line, items: [] as PlanItem[] }));
  const adjustmentsApplied: { adjustmentId: string; productId: string; label: string }[] = [];
  const candidates: PlanItem[] = [];
  const seen = new Set<string>(); // an article number twice on one sheet is planned once
  for (const p of parsed.products) {
    const inv = byId.get(p.id);
    if (!inv) continue;
    if (seen.has(p.id)) {
      if (!problems.some((x) => x.kind === "duplicate_product" && x.product === `${p.name} (${p.id})`)) problems.push({ kind: "duplicate_product", sheet: sheet.name, product: `${p.name} (${p.id})` });
      continue;
    }
    seen.add(p.id);
    // The day's confirmed orders from the sheet (a history estimate for an unfilled day is not an order), whole cartons.
    const day = inv.forecast.days[0];
    const orders = day?.source === "confirmed" ? Math.ceil(day.orders) : 0;
    const production = inv.recommended;
    // Only products to produce go on the plan (like the factory's PlayPlan); Hinkar (line 5) is ALWAYS on it.
    const quantity = quantityBasis === "orders" ? orders : production;
    const info = infoFor(p);
    const makeItem = (qty: number): PlanItem => {
      const item: PlanItem = {
        id: p.id,
        product: p.name,
        cartons: production,
        stock: inv.onHand,
        orders,
        ordersAhead: Math.max(0, Math.ceil(inv.forecast.total - orders)),
        plannerPlan: p.days[weekday]?.plan ?? 0,
        quantity: qty,
        info,
        explanation: inv.explanation, // replaced below for the orders basis
        ...(inv.build ? { build: inv.build } : {}),
        reserve: inv.reserve,
        available: inv.available,
        position: inv.position,
        incoming: inv.incoming,
        netRequirement: inv.netRequirement,
        rounded: production,
        pallets: inv.batches,
        palletSize: inv.params.batchSize.value ?? 1,
        batchSource: inv.params.batchSize.source,
        assumed: inv.params.batchSize.assumed,
        target: inv.target,
        safety: inv.params.safety.value ?? 0,
        forecast: inv.forecast.total,
        forecastConfirmed: inv.forecast.confirmed,
        forecastEstimated: inv.forecast.estimated,
        coverageDays: inv.forecast.days.length,
        capped: inv.capped,
        shortageDate: inv.shortageDate,
        ...(inv.adjustmentsApplied.length > 0 ? { adjustments: inv.adjustmentsApplied.map((a) => a.label) } : {}),
        ...(quantityBasis === "orders" ? { quantityBasis } : {}),
      };
      if (quantityBasis === "orders") item.explanation = explainPlanItem(item, lookaheadDays, "en");
      return item;
    };
    if (!info.line) {
      if (quantity !== 0) problems.push({ kind: "unknown_product", product: `${p.name} (${p.id})` });
      continue;
    }
    // Only products to produce go on the plan (like the factory's PlayPlan); Hinkar (line 5) is ALWAYS on it.
    if (quantity === 0 && info.line !== HINKAR_LINE) {
      candidates.push(makeItem(0));
      continue;
    }
    const item = makeItem(quantity);
    for (const a of inv.adjustmentsApplied) adjustmentsApplied.push({ adjustmentId: a.adjustmentId, productId: p.id, label: a.label });
    lines[info.line - 1].items.push(item);
  }

  const result: PlanResult = {
    lines,
    totalCartons: lines.reduce((sum, l) => sum + l.items.reduce((t, i) => t + i.quantity, 0), 0),
    products: parsed.products.map(({ id, name }) => ({ id, name })),
    lookaheadDays,
    quantityBasis,
    problems,
    ...(adjustmentsApplied.length > 0 ? { adjustmentsApplied } : {}),
  };
  return { result, candidates };
}

/**
 * The explanation of a plan item in the UI language. New items (with the shared-calculation fields) get the reserve and
 * pallet-aware text; old stored runs fall back to the old text.
 */
export function explainPlanItem(item: PlanItem, lookaheadDays: number, lang: "en" | "sv" = "en"): string {
  if (item.overridden) return `${explainFinal(item, lang)} ${explainPlanItem({ ...item, quantity: item.suggested ?? 0, overridden: false }, lookaheadDays, lang)}`;
  if (item.addedFromSuggestion) return explainFill(item, lang);
  if (item.netRequirement === undefined || item.rounded === undefined) return explainSuggestion(item, lookaheadDays, lang);
  if (item.build) return explainBuild(item.build, lang, item.palletSize ?? 1);
  // With the "orders" basis the PlayPlan quantity is the day's orders, not the calculated production.
  const ordersBasis = item.quantityBasis === "orders";
  const basis = ordersBasis ? (lang === "sv" ? `På PlayPlan: dagens order ${item.quantity} (inställning). Beräknad produktion: ` : `On the PlayPlan: today's orders ${item.quantity} (setting). Calculated production: `) : "";
  const text = explain(
    {
      position: item.position ?? item.stock,
      onHand: item.stock,
      reserved: 0,
      reserve: item.reserve ?? 0,
      available: item.available,
      incoming: item.incoming ?? 0,
      coverageDays: item.coverageDays ?? lookaheadDays + 1,
      forecast: item.forecast ?? item.orders + item.ordersAhead,
      forecastConfirmed: item.forecastConfirmed ?? (item.forecast ?? item.orders + item.ordersAhead) - (item.forecastEstimated ?? 0),
      forecastEstimated: item.forecastEstimated ?? 0,
      safety: item.safety ?? 0,
      target: item.target ?? 0,
      net: item.netRequirement,
      recommended: item.rounded,
      batchSize: item.palletSize ?? 1,
      capped: item.capped ?? false,
      adjustments: item.adjustments,
    },
    lang,
  );
  if (!ordersBasis) return text;
  // the row is on the plan because of the orders setting, so do not say there is nothing to produce
  return basis + text.replace("Stock covers the target: nothing to produce.", "Stock covers the target; no production is calculated.").replace("Lagret täcker målet: inget att producera.", "Lagret täcker målet; ingen produktion beräknas.");
}

/** A week sheet's name: a digit + the ISO week 01-53 ("653", 2026 week 53; "701", 2027 week 1) or a 2-digit year + the week ("2653"). */
export const isWeekSheetName = (name: string): boolean => /^(\d|\d{2})(0[1-9]|[1-4]\d|5[0-3])$/.test(name.trim());

/** A week sheet = a week-code NAME and the header row (Artikelnr + Artikel, with at least one "Plan <day>" column).
 *  Template ("Mall") and helper sheets ("Kampanj 275g", "bemanning", "Blad1" ...) are not week sheets and are ignored silently. */
export function isWeekSheet(sheet: { name: string; rows: Cell[][] }): boolean {
  if (!isWeekSheetName(sheet.name)) return false;
  return sheet.rows.slice(0, 50).some((r) => r.some((c) => lower(c) === "artikelnr") && r.some((c) => lower(c) === "artikel") && r.some((c) => planHeaderDay(c) !== null));
}

/** The sheet for the week containing `date`, if the workbook has it. Of several sheets with the week's name the one with the header row wins;
 *  a week-named sheet without a header is still returned (the plan then reports header_missing for it, not sheet_missing). */
export function findWeekSheet<T extends { name: string; rows?: Cell[][] }>(sheets: T[], date: string): T | undefined {
  const names = weekSheetNames(date);
  const named = sheets.filter((s) => names.includes(s.name.trim()));
  return named.find((s) => s.rows !== undefined && isWeekSheet(s as { name: string; rows: Cell[][] })) ?? named[0];
}

/**
 * Pre-selects a line from the product name. Matches the file's own groups
 * (HUM&röror, FAL, Vitlök). Only a suggestion: the planner confirms it,
 * except in the trial where nothing is saved.
 */
export function suggestLine(product: string): Line | undefined {
  if (isHinkarName(product)) return HINKAR_LINE; // buckets: standalone line 5, whatever the product is
  const p = product.toLowerCase();
  if (/(ompack|repack)/.test(p)) return 4;
  if (/(falafel|burgare|borgare|smet|ärtröra fryst)/.test(p)) return 2;
  if (/toum/.test(p)) return 1; // garlic sauce, but made on the hummus line (factory's PlayPlan)
  if (/vitlök pressad/.test(p)) return 2; // garlic is made with the falafel (line 2)
  if (/(sås|sauce|dressing|vinaigrette)/.test(p)) return 3;
  if (/(hummus|hum |röra|gucamole|guacamole|tapenade)/.test(p)) return 1;
  return undefined;
}
