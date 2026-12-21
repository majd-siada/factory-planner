// Cell rules for the product register. ONE module used by the browser (the register page and the
// trial) and by the server (API routes, plan requests), so both always agree.
// Pure functions only. Empty input clears an optional cell (value: undefined).
import { LINES, type Line } from "./planning";
import { UNITS, type Unit } from "./products";
import { REGISTER_FIELDS, type RegisterError, type RegisterField, type RegisterRow, type ValidationCode } from "./register-types";

export type CellResult = { ok: true; value: string | number | boolean | undefined } | { ok: false; code: ValidationCode };

export const MAX_REGISTER_ROWS = 2000;
const TEXT_MAX = 60;
const NUMBER_MAX = 10_000_000;

const empty = (raw: unknown) => raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "");
const fail = (code: ValidationCode): CellResult => ({ ok: false, code });
const ok = (value: string | number | boolean | undefined): CellResult => ({ ok: true, value });

/** "1 200" / "2,5" / 12 -> number; null if it is not a number at all. */
function toNumber(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/\s/g, "").replace(",", ".");
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

function optionalText(raw: unknown, max = TEXT_MAX): CellResult {
  if (empty(raw)) return ok(undefined);
  if (typeof raw !== "string") return fail("invalid");
  const s = raw.trim();
  return s.length > max ? fail("invalid") : ok(s);
}

/** Validate one cell. `raw` is whatever the user typed or the API received. */
export function validateCell(field: RegisterField, raw: unknown): CellResult {
  switch (field) {
    case "name": {
      if (empty(raw)) return fail("required");
      const s = String(raw).trim();
      if (/\d/.test(s)) return fail("name_digits");
      return s.length > 120 ? fail("invalid") : ok(s);
    }
    case "id": {
      if (empty(raw)) return fail("required");
      const s = String(raw).trim();
      return /^\d{1,30}$/.test(s) ? ok(s) : fail("id_not_digits");
    }
    case "cartonCount": {
      if (empty(raw)) return ok(undefined);
      const n = toNumber(raw);
      if (n === null) return fail("not_whole");
      if (n < 0) return fail("negative");
      return Number.isInteger(n) && n <= NUMBER_MAX ? ok(n) : fail("not_whole");
    }
    case "reserve": {
      if (empty(raw)) return ok(undefined);
      const n = toNumber(raw);
      if (n === null) return fail("not_number");
      if (n < 0) return fail("negative");
      return n <= NUMBER_MAX ? ok(n) : fail("not_number");
    }
    case "kgPerCarton": {
      if (empty(raw)) return ok(undefined);
      const n = toNumber(raw);
      if (n === null) return fail("not_number");
      return n > 0 && n <= 1000 ? ok(n) : fail("negative");
    }
    case "line": {
      if (empty(raw)) return ok(undefined);
      const n = toNumber(raw);
      return n !== null && LINES.includes(n as Line) ? ok(n) : fail("invalid");
    }
    case "unit": {
      if (empty(raw)) return ok(undefined);
      return UNITS.includes(raw as Unit) ? ok(raw as Unit) : fail("invalid");
    }
    case "flexible": {
      if (empty(raw)) return ok(undefined);
      if (raw === true || raw === "true") return ok(true);
      if (raw === false || raw === "false") return ok(false);
      return fail("invalid");
    }
    case "spec":
      return optionalText(raw, 30);
    case "marking":
      return optionalText(raw, 30);
    case "allergen":
    case "group":
    case "brand":
      return optionalText(raw);
  }
}

/** Validate a whole register. Returns cleaned rows (when there are no errors) or every error, with the row id. */
export function validateRows(input: unknown): { rows: RegisterRow[]; errors: RegisterError[] } {
  const whole = (): RegisterError[] => [{ id: "", field: "id", code: "invalid" }];
  if (!Array.isArray(input) || input.length > MAX_REGISTER_ROWS) return { rows: [], errors: whole() };
  const errors: RegisterError[] = [];
  const rows: RegisterRow[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { rows: [], errors: whole() };
    const r = raw as Record<string, unknown>;
    const idCell = validateCell("id", r.id);
    const label = idCell.ok ? String(idCell.value) : String(r.id ?? "");
    const row: Record<string, unknown> = {};
    for (const field of REGISTER_FIELDS) {
      const cell = validateCell(field, r[field]);
      if (!cell.ok) errors.push({ id: label, field, code: cell.code });
      else if (cell.value !== undefined) row[field] = cell.value;
    }
    if (idCell.ok) {
      if (seen.has(label)) errors.push({ id: label, field: "id", code: "invalid" });
      seen.add(label);
    }
    rows.push(row as unknown as RegisterRow);
  }
  return { rows: errors.length ? [] : rows, errors };
}

/**
 * Validate a register map as the trial's browser sends it ({ [articleNo]: { line, group, ... } }):
 * only the cells that are present are checked (a legacy register has no names), and nothing is required.
 */
export function validateRegisterMap(input: unknown): RegisterError[] {
  if (input === undefined || input === null) return [];
  if (typeof input !== "object" || Array.isArray(input)) return [{ id: "", field: "id", code: "invalid" }];
  const errors: RegisterError[] = [];
  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length > MAX_REGISTER_ROWS) return [{ id: "", field: "id", code: "invalid" }];
  for (const [id, raw] of entries) {
    const idCell = validateCell("id", id);
    if (!idCell.ok) errors.push({ id, field: "id", code: idCell.code });
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push({ id, field: "id", code: "invalid" });
      continue;
    }
    const r = raw as Record<string, unknown>;
    for (const field of REGISTER_FIELDS) {
      if (field === "id" || empty(r[field])) continue;
      const cell = validateCell(field, r[field]);
      if (!cell.ok) errors.push({ id, field, code: cell.code });
    }
  }
  return errors;
}
