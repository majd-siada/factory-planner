// Server side of the product register page: GET/PUT /api/register and PATCH /api/register/{id}.
// The routes only call these functions. Rows live in the `products` table (JSON per article number);
// the strategic reserve lives in product_params.reserve, shared with the dashboard.
import { getAllParams, getRegister, latestPlanRun, saveParams, saveRegister } from "./db";
import { groupNamesByLine } from "./groups";
import { own, type ProductInfo, type Register } from "./products";
import { seedRowFromSheet } from "./register-seed";
import { REGISTER_FIELDS, type RegisterError, type RegisterField, type RegisterRow, type RegisterResponse } from "./register-types";
import { validateCell, validateRows } from "./register-validation";
import type { ApiResult } from "./inventory-service";

const toRow = (id: string, info: ProductInfo, reserve: number | null): RegisterRow => {
  const { reserve: _ignored, ...rest } = info;
  return { id, name: "", ...rest, ...(reserve !== null ? { reserve } : {}) } as RegisterRow;
};

/** Saved rows plus products of the latest sheet that are not saved yet (seeded from the sheet), sheet order first. */
export function loadRegisterRows(): RegisterRow[] {
  const saved = getRegister();
  const params = getAllParams();
  const fromSheet = latestPlanRun()?.result?.products ?? [];
  const sheetNames = new Map(fromSheet.map((p) => [p.id, p.name]));
  const ids = [...new Set([...fromSheet.map((p) => p.id), ...Object.keys(saved)])];
  return ids.map((id) => {
    const reserve = params[id]?.reserve ?? null;
    const savedInfo = own(saved, id);
    if (savedInfo) return toRow(id, savedInfo, reserve);
    const seeded = seedRowFromSheet(id, sheetNames.get(id) ?? "");
    return { ...seeded, ...(reserve !== null ? { reserve } : {}) };
  });
}
const currentRows = loadRegisterRows;

export function registerResponse(): RegisterResponse {
  const rows = currentRows();
  const register: Register = Object.fromEntries(rows.map((r) => [r.id, r as ProductInfo]));
  return { rows, groups: groupNamesByLine(register, rows.map((r) => r.id)) };
}

const canon = (v: unknown) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

/**
 * Full replace of the saved register. Nothing is saved unless every row was validated by the caller.
 * Rows that are still exactly what the sheet would seed (and not saved before) stay virtual: they are not persisted,
 * so the "unknown product" warning keeps working until someone really edits the row.
 * A reserve is cleared only for a row that was visible before and is removed now, never for an id that is merely absent.
 * Returns true if anything changed.
 */
export function saveRows(rows: RegisterRow[]): boolean {
  const savedBefore = getRegister();
  const paramsBefore = getAllParams();
  const visibleBefore = new Set(currentRows().map((r) => r.id));
  const sheetNames = new Map((latestPlanRun()?.result?.products ?? []).map((p) => [p.id, p.name]));
  const untouchedSeed = (r: RegisterRow) => !own(savedBefore, r.id) && sheetNames.has(r.id) && r.reserve === undefined && canon(r) === canon(seedRowFromSheet(r.id, sheetNames.get(r.id)!));

  const register: Register = {};
  for (const { id, reserve: _reserve, ...info } of rows.filter((r) => !untouchedSeed(r))) register[id] = info as ProductInfo;
  const registerBefore = canon(savedBefore);
  saveRegister(register);
  let changed = canon(getRegister()) !== registerBefore;

  const ids = new Set(rows.map((r) => r.id));
  for (const r of rows) {
    if ((r.reserve ?? null) !== (paramsBefore[r.id]?.reserve ?? null)) {
      saveParams(r.id, { reserve: r.reserve ?? null });
      changed = true;
    }
  }
  for (const id of visibleBefore) {
    if (!ids.has(id) && (paramsBefore[id]?.reserve ?? null) !== null) {
      saveParams(id, { reserve: null });
      changed = true;
    }
  }
  return changed;
}

const unprocessable = (errors: RegisterError[]): ApiResult => ({ status: 422, body: { errors } });

export function registerGet(): ApiResult {
  return { status: 200, body: registerResponse() };
}

export function registerPut(body: unknown): ApiResult {
  const input = body && typeof body === "object" ? (body as { rows?: unknown }).rows : undefined;
  const { rows, errors } = validateRows(input, currentRows()); // only changed cells are validated
  if (errors.length > 0) return unprocessable(errors);
  const changed = saveRows(rows);
  return { status: 200, body: { rows: currentRows() }, changed };
}

export function registerPatch(id: string, body: unknown): ApiResult {
  const b = (body && typeof body === "object" ? body : {}) as { field?: unknown; value?: unknown };
  if (!/^\d{1,30}$/.test(id)) return unprocessable([{ id, field: "id", code: "id_not_digits" }]);
  if (typeof b.field !== "string" || !(REGISTER_FIELDS as readonly string[]).includes(b.field)) return unprocessable([{ id, field: "id", code: "invalid" }]);
  const field = b.field as RegisterField;
  const rows = currentRows();
  const row = rows.find((r) => r.id === id);
  if (!row) return { status: 404, body: { error: "unknown_row" } };
  if (field === "id") return unprocessable([{ id, field, code: "invalid" }]); // the article number is the key
  const cell = validateCell(field, b.value);
  if (!cell.ok) return unprocessable([{ id, field, code: cell.code }]);
  const next = { ...row } as Record<string, unknown>;
  if (cell.value === undefined) delete next[field];
  else next[field] = cell.value;
  const changed = saveRows(rows.map((r) => (r.id === id ? (next as unknown as RegisterRow) : r)));
  return { status: 200, body: { rows: currentRows() }, changed };
}


/** The server-side call behind PATCH /api/register/{id}; the /register page can call it directly (no HTTP self-fetch). */
export function patchRegisterCell(id: string, field: unknown, value: unknown): ApiResult {
  return registerPatch(id, { field, value });
}

/** POST /api/register { id, name }: add a product row. 201 { rows } | 422 { errors } | duplicate id -> 422 id invalid. */
export function registerAdd(body: unknown): ApiResult {
  const b = (body && typeof body === "object" ? body : {}) as { id?: unknown; name?: unknown };
  const idCell = validateCell("id", b.id);
  const nameCell = validateCell("name", b.name);
  const errors: RegisterError[] = [];
  const label = idCell.ok ? String(idCell.value) : typeof b.id === "string" || typeof b.id === "number" ? String(b.id) : "";
  if (!idCell.ok) errors.push({ id: label, field: "id", code: idCell.code });
  if (!nameCell.ok) errors.push({ id: label, field: "name", code: nameCell.code });
  const rows = currentRows();
  if (idCell.ok && rows.some((r) => r.id === label)) errors.push({ id: label, field: "id", code: "invalid" });
  if (errors.length > 0) return unprocessable(errors);
  const changed = saveRows([...rows, { id: label, name: String((nameCell as { value: unknown }).value) }]);
  return { status: 201, body: { rows: currentRows() }, changed };
}

/** DELETE /api/register/{id}: remove a saved row (and its reserve). A product that is still on the sheet comes back seeded. */
export function registerDelete(id: string): ApiResult {
  if (!/^\d{1,30}$/.test(id)) return unprocessable([{ id, field: "id", code: "id_not_digits" }]);
  const rows = currentRows();
  if (!rows.some((r) => r.id === id)) return { status: 404, body: { error: "unknown_row" } };
  const changed = saveRows(rows.filter((r) => r.id !== id));
  return { status: 200, body: { rows: currentRows() }, changed };
}
