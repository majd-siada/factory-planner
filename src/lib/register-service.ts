// Server side of the product register page: GET/PUT /api/register and PATCH /api/register/{id}.
// The routes only call these functions. Rows live in the `products` table (JSON per article number);
// the strategic reserve lives in product_params.reserve, shared with the dashboard.
import { getAllParams, getRegister, latestPlanRun, saveParams, saveRegister } from "./db";
import { groupNamesByLine } from "./groups";
import { specFromName, type ProductInfo, type Register } from "./products";
import { REGISTER_FIELDS, type RegisterError, type RegisterField, type RegisterRow, type RegisterResponse } from "./register-types";
import { validateCell, validateRows } from "./register-validation";
import type { ApiResult } from "./inventory-service";

/** "Sevan Hummus Original 275gx6" -> "Sevan Hummus Original": the register name has no digits (the spec is its own field). */
export function nameFromSheet(sheetName: string): string {
  const spec = specFromName(sheetName);
  const stripped = spec ? sheetName.replace(new RegExp(spec.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/x/gi, "\\s*[xX]\\s*"), "i"), "") : sheetName;
  return stripped.split(/\s+/).filter((w) => w && !/\d/.test(w)).join(" ").trim();
}

const toRow = (id: string, info: ProductInfo, fallbackName: string, reserve: number | null): RegisterRow => {
  const { name, reserve: _ignored, ...rest } = info;
  return { id, name: name ?? fallbackName, ...rest, ...(reserve !== null ? { reserve } : {}) };
};

/** Saved rows plus products of the latest sheet that are not saved yet (name only), sheet order first. */
export function currentRows(): RegisterRow[] {
  const saved = getRegister();
  const params = getAllParams();
  const fromSheet = latestPlanRun()?.result?.products ?? [];
  const ids = [...new Set([...fromSheet.map((p) => p.id), ...Object.keys(saved)])];
  const names = new Map(fromSheet.map((p) => [p.id, nameFromSheet(p.name)]));
  return ids.map((id) => toRow(id, saved[id] ?? {}, names.get(id) ?? "", params[id]?.reserve ?? null));
}

export function registerResponse(): RegisterResponse {
  const rows = currentRows();
  const register: Register = Object.fromEntries(rows.map((r) => [r.id, r as ProductInfo]));
  return { rows, groups: groupNamesByLine(register) };
}

/** Full replace. Nothing is saved unless every row is valid. */
export function saveRows(rows: RegisterRow[]): void {
  const register: Register = {};
  for (const { id, reserve: _reserve, ...info } of rows) register[id] = info as ProductInfo;
  const before = getAllParams();
  saveRegister(register);
  const ids = new Set(rows.map((r) => r.id));
  for (const r of rows) if ((r.reserve ?? null) !== (before[r.id]?.reserve ?? null)) saveParams(r.id, { reserve: r.reserve ?? null });
  for (const [id, p] of Object.entries(before)) if (!ids.has(id) && p.reserve !== null) saveParams(id, { reserve: null });
}

const unprocessable = (errors: RegisterError[]): ApiResult => ({ status: 422, body: { errors } });

export function registerGet(): ApiResult {
  return { status: 200, body: registerResponse() };
}

export function registerPut(body: unknown): ApiResult {
  const input = body && typeof body === "object" ? (body as { rows?: unknown }).rows : undefined;
  const { rows, errors } = validateRows(input);
  if (errors.length > 0) return unprocessable(errors);
  saveRows(rows);
  return { status: 200, body: { rows: currentRows() } };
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
  saveRows(rows.map((r) => (r.id === id ? (next as unknown as RegisterRow) : r)));
  return { status: 200, body: { rows: currentRows() } };
}

