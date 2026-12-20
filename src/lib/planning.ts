// The planning rules. Pure functions only (no files, no database), so they are
// easy to test. See tests/planning.test.ts.
//
// Expected Excel layout: one sheet per day, named after the weekday
// (Swedish or English, e.g. "Måndag" or "Monday"; all 7 days are recognised). On each sheet:
//   row 1:     [any label] | customer 1 | customer 2 | ... | (optional) "Producerat"/"Produced"
//   row 2...:  product name | cartons    | cartons    | ... | cartons already produced

export type Cell = string | number | boolean | Date | null | undefined;

export type Line = 1 | 2 | 3 | 4;
export const LINES: Line[] = [1, 2, 3, 4];

export type Problem =
  | { kind: "sheet_missing"; sheet: string }
  | { kind: "header_missing"; sheet: string }
  | { kind: "invalid_number"; row: number; product: string; column: string; value: string }
  | { kind: "produced_exceeds"; product: string; ordered: number; produced: number }
  | { kind: "unknown_product"; product: string };

export interface ProductTotal {
  product: string;
  ordered: number;
  produced: number;
}

export interface PlanItem {
  product: string;
  cartons: number;
}

export interface PlanResult {
  lines: { line: Line; items: PlanItem[] }[];
  totalCartons: number;
  products: string[]; // every product seen in the sheet, in file order
  problems: Problem[];
}

const WEEKDAY_NAMES: Record<number, string[]> = {
  1: ["måndag", "mandag", "monday", "mån", "mon"],
  2: ["tisdag", "tuesday", "tis", "tue"],
  3: ["onsdag", "wednesday", "ons", "wed"],
  4: ["torsdag", "thursday", "tor", "thu"],
  5: ["fredag", "friday", "fre", "fri"],
  6: ["lördag", "lordag", "saturday", "lör", "sat"],
  0: ["söndag", "sondag", "sunday", "sön", "sun"],
};

const PRODUCED_HEADERS = ["producerat", "produced"];

const norm = (v: Cell) => (v === null || v === undefined ? "" : String(v).trim());

/** Find the sheet for a weekday (0 = Sunday, 1 = Monday ... 6 = Saturday) by its name. */
export function findDaySheet<T extends { name: string }>(sheets: T[], weekday: number): T | undefined {
  const names = WEEKDAY_NAMES[weekday] ?? [];
  return sheets.find((s) => names.includes(s.name.trim().toLowerCase()));
}

/** Read a cell as a carton count. Empty -> 0. Returns null if it is not a whole number >= 0. */
export function parseCartons(v: Cell): number | null {
  if (v === null || v === undefined) return 0;
  if (typeof v === "string") {
    const s = v.trim().replace(/\s/g, "");
    if (s === "") return 0;
    if (!/^\d+$/.test(s)) return null;
    return Number(s);
  }
  if (typeof v === "number" && Number.isInteger(v) && v >= 0) return v;
  return null;
}

/** Sum ordered cartons per product across all customers, and read the produced column. */
export function parseDaySheet(sheetName: string, rows: Cell[][]): { totals: ProductTotal[]; problems: Problem[] } {
  const problems: Problem[] = [];
  const headerIndex = rows.findIndex((r) => r.some((c) => norm(c) !== ""));
  if (headerIndex === -1) return { totals: [], problems: [{ kind: "header_missing", sheet: sheetName }] };

  const header = rows[headerIndex].map(norm);
  let producedCol = -1;
  const customerCols: number[] = [];
  header.forEach((h, i) => {
    if (i === 0 || h === "") return;
    if (PRODUCED_HEADERS.includes(h.toLowerCase())) producedCol = i;
    else customerCols.push(i);
  });
  if (customerCols.length === 0) return { totals: [], problems: [{ kind: "header_missing", sheet: sheetName }] };

  const byProduct = new Map<string, ProductTotal>();
  rows.slice(headerIndex + 1).forEach((row, offset) => {
    const product = norm(row[0]);
    if (product === "") return;
    const rowNumber = headerIndex + offset + 2; // as shown in Excel (1-based)
    const total = byProduct.get(product) ?? { product, ordered: 0, produced: 0 };

    const read = (col: number): number => {
      const n = parseCartons(row[col]);
      if (n === null) {
        problems.push({ kind: "invalid_number", row: rowNumber, product, column: header[col], value: norm(row[col]) });
        return 0;
      }
      return n;
    };

    for (const col of customerCols) total.ordered += read(col);
    if (producedCol !== -1) total.produced += read(producedCol);
    byProduct.set(product, total);
  });

  return { totals: [...byProduct.values()], problems };
}

/** Turn product totals into the plan: remaining cartons per product, grouped by line. */
export function buildPlan(totals: ProductTotal[], productLines: Record<string, Line>): PlanResult {
  const problems: Problem[] = [];
  const lines = LINES.map((line) => ({ line, items: [] as PlanItem[] }));

  for (const t of totals) {
    if (t.produced > t.ordered) {
      problems.push({ kind: "produced_exceeds", product: t.product, ordered: t.ordered, produced: t.produced });
    }
    const remaining = Math.max(0, t.ordered - t.produced);
    if (remaining === 0) continue;

    const line = productLines[t.product];
    if (!line) {
      problems.push({ kind: "unknown_product", product: t.product });
      continue;
    }
    lines[line - 1].items.push({ product: t.product, cartons: remaining });
  }

  return {
    lines,
    totalCartons: lines.reduce((sum, l) => sum + l.items.reduce((s, i) => s + i.cartons, 0), 0),
    products: totals.map((t) => t.product),
    problems,
  };
}

/** Full rule: pick the sheet for the plan date's weekday, sum it, and build the plan. */
export function planForWeekday(
  sheets: { name: string; rows: Cell[][] }[],
  weekday: number,
  productLines: Record<string, Line>,
): PlanResult {
  const sheet = findDaySheet(sheets, weekday);
  if (!sheet) {
    const expected = WEEKDAY_NAMES[weekday]?.[0] ?? String(weekday);
    return { lines: [], totalCartons: 0, products: [], problems: [{ kind: "sheet_missing", sheet: expected }] };
  }
  const parsed = parseDaySheet(sheet.name, sheet.rows);
  const plan = buildPlan(parsed.totals, productLines);
  return { ...plan, problems: [...parsed.problems, ...plan.problems] };
}

/** Pre-selects a line on the Products page. Only a suggestion: the planner confirms it. */
export function suggestLine(product: string): Line | undefined {
  const p = product.toLowerCase();
  if (p.includes("hummus")) return 1;
  if (p.includes("falafel")) return 2;
  if (/(sås|sauce|dressing|tahini)/.test(p)) return 3;
  if (/(ompack|repack)/.test(p)) return 4;
  return undefined;
}
