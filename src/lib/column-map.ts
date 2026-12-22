// Manual column mapping for the order sheet: for the columns the parser finds by header text (Artikelnr, Artikel,
// Inv. Jeeves) the planner can say which column to use when automatic detection fails on a sheet.
// Automatic detection stays the default and WINS where it finds the column. Pure.
export type ColumnMapField = "id" | "name" | "stock";
export const COLUMN_MAP_FIELDS: readonly ColumnMapField[] = ["id", "name", "stock"];
/** id = Artikelnr, name = Artikel, stock = Inv. Jeeves. A value is the header text (exact, case-insensitive) or a 0-based column index. */
export type ColumnMap = Partial<Record<ColumnMapField, string | number>>;

export const MAX_COLUMN_INDEX = 200;
const MAX_HEADER_TEXT = 60;

export interface ColumnMapError {
  path: string;
  code: "invalid" | "range" | "not_whole";
}

/** Validate the `columnMap` of a plan request. Unknown keys and bad values are errors (the request answers 422). */
export function sanitizeColumnMap(input: unknown): { map: ColumnMap; errors: ColumnMapError[] } {
  const map: ColumnMap = {};
  const errors: ColumnMapError[] = [];
  if (input === undefined || input === null) return { map, errors };
  if (typeof input !== "object" || Array.isArray(input)) return { map, errors: [{ path: "columnMap", code: "invalid" }] };
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const path = `columnMap.${key}`;
    if (!(COLUMN_MAP_FIELDS as readonly string[]).includes(key)) {
      errors.push({ path, code: "invalid" });
      continue;
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value) || !Number.isInteger(value)) errors.push({ path, code: "not_whole" });
      else if (value < 0 || value > MAX_COLUMN_INDEX) errors.push({ path, code: "range" });
      else map[key as ColumnMapField] = value;
    } else if (typeof value === "string") {
      const text = value.trim();
      if (text === "" || text.length > MAX_HEADER_TEXT) errors.push({ path, code: "invalid" });
      else map[key as ColumnMapField] = text;
    } else errors.push({ path, code: "invalid" });
  }
  return { map, errors };
}
