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
      if (typeof raw !== "string" && typeof raw !== "number") return fail("invalid");
      const s = String(raw).trim();
      return s.length > 120 ? fail("invalid") : ok(s);
    }
    case "id": {
      if (empty(raw)) return fail("required");
      if (typeof raw !== "string" && typeof raw !== "number") return fail("id_not_digits");
      const s = String(raw).trim();
      return /^\d{1,30}$/.test(s) ? ok(s) : fail("id_not_digits");
    }
    case "cartonCount": {
      // Cartons per pallet: a positive whole number. Empty = not entered (the assumed fallback is used).
      if (empty(raw)) return ok(undefined);
      const n = toNumber(raw);
      if (n === null) return fail("not_whole");
      if (n <= 0) return fail("not_positive");
      return Number.isInteger(n) && n <= NUMBER_MAX ? ok(n) : fail("not_whole");
    }
    case "reserve": {
      if (empty(raw)) return ok(undefined);
      const n = toNumber(raw);
      if (n === null) return fail("not_number");
      if (n < 0) return fail("negative");
      return n <= NUMBER_MAX ? ok(n + 0) : fail("not_number");
    }
    case "kgPerCarton": {
      if (empty(raw)) return ok(undefined);
      const n = toNumber(raw);
      if (n === null) return fail("not_number");
      if (n <= 0) return fail("negative");
      return n <= 1000 ? ok(n) : fail("invalid");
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
    case "productionType": {
      if (empty(raw)) return ok(undefined);
      return raw === "stock" || raw === "order" ? ok(raw) : fail("invalid");
    }
    case "buildDays": {
      // order-days of demand held after production: more than 0, at most 10
      if (empty(raw)) return ok(undefined);
      const n = toNumber(raw);
      if (n === null) return fail("not_number");
      if (n <= 0) return fail("not_positive");
      return n >= 1 && n <= 10 && Number.isInteger(n * 2) ? ok(n) : fail("invalid"); // 1 to 10 in steps of 0.5
    }
    case "triggerDays": {
      if (empty(raw)) return ok(undefined);
      const n = toNumber(raw);
      if (n === null) return fail("not_number");
      if (n <= 0) return fail("not_positive");
      return n >= 0.5 && n <= 5 && Number.isInteger(n * 2) ? ok(n) : fail("invalid");
    }
    case "fridayTarget": {
      // share of next week's expected orders held after Friday: 0..1.5
      if (empty(raw)) return ok(undefined);
      const n = toNumber(raw);
      if (n === null) return fail("not_number");
      if (n < 0) return fail("negative");
      return n <= 1.5 ? ok(n) : fail("invalid");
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

const same = (raw: unknown, stored: unknown): boolean => (empty(raw) && empty(stored)) || raw === stored || (!empty(raw) && !empty(stored) && String(raw).trim() === String(stored).trim());

/**
 * Validate a whole register (PUT /api/register). Returns cleaned rows (when there are no errors) or every error, with the row id.
 * With `existing` (the rows as stored/seeded now), a cell that is unchanged is NOT validated and keeps its stored value:
 * a legacy stored value never makes the whole register fail. A row that is not in
 * `existing` is new: all its cells are validated.
 */
export function validateRows(input: unknown, existing: RegisterRow[] = []): { rows: RegisterRow[]; errors: RegisterError[] } {
  const whole = (): RegisterError[] => [{ id: "", field: "id", code: "invalid" }];
  if (!Array.isArray(input) || input.length > MAX_REGISTER_ROWS) return { rows: [], errors: whole() };
  const stored = new Map(existing.map((r) => [r.id, r as unknown as Record<string, unknown>]));
  const errors: RegisterError[] = [];
  const rows: RegisterRow[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { rows: [], errors: whole() };
    const r = raw as Record<string, unknown>;
    const old = typeof r.id === "string" || typeof r.id === "number" ? stored.get(String(r.id).trim()) : undefined;
    const idCell = old ? ok(String(old.id)) : validateCell("id", r.id);
    const label = idCell.ok ? String(idCell.value) : typeof r.id === "string" || typeof r.id === "number" ? String(r.id) : "";
    const row: Record<string, unknown> = {};
    for (const field of REGISTER_FIELDS) {
      if (old && (field === "id" || same(r[field], old[field]))) {
        if (old[field] !== undefined && old[field] !== null) row[field] = old[field];
        continue;
      }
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
 * only the cells that are present are checked, and nothing is required.
 */
export function validateRegisterMap(input: unknown): RegisterError[] {
  if (input === undefined || input === null) return [];
  if (typeof input !== "object" || Array.isArray(input)) return [{ id: "", field: "id", code: "invalid" }];
  const errors: RegisterError[] = [];
  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length > MAX_REGISTER_ROWS) return [{ id: "", field: "id", code: "invalid" }];
  for (const [id, raw] of entries) {
    // Article numbers come from the order sheet, which may have letters: only a safe key is required here.
    if (!/^[\w.-]{1,30}$/.test(id) || id === "__proto__") errors.push({ id, field: "id", code: "invalid" });
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push({ id, field: "id", code: "invalid" });
      continue;
    }
    const r = raw as Record<string, unknown>;
    for (const field of REGISTER_FIELDS) {
      if (field === "id" || field === "name" || empty(r[field])) continue; // names are free text and unused by the plan
      const cell = validateCell(field, r[field]);
      if (!cell.ok) errors.push({ id, field, code: cell.code });
    }
  }
  return errors;
}
