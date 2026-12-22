// Server side of the inventory API: reads the workbook and the database, validates requests.
// The routes in src/app/api only call these functions and turn the result into a Response.
import { addDays, factoryNow } from "./dates";
import { hasProductionCompletion, getAllParams, getParams, getRegister, getSettings, insertMovement, latestPlanRun, listMovements, replaceProductionCompletion, saveParams } from "./db";
import type { Cell } from "./planning";
import { MOVEMENT_KINDS, PARAM_KEYS, type ExplainLang, type MovementKind, type ParamKey, type ProductParams } from "./inventory";
import { computeInventory, type InventoryResult } from "./inventory-model";
import { getOrderSource } from "./order-source";
import { own } from "./products";

export interface ApiResult {
  status: number;
  body: unknown;
  /** Register writes: true if something was really saved (the routes re-plan only then). */
  changed?: boolean;
}
const bad = (error: string, status = 400): ApiResult => ({ status, body: { error } });

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PRODUCT_ID = /^[\w.-]{1,30}$/;

/** A real calendar date in YYYY-MM-DD form. */
export function isDate(v: unknown): v is string {
  if (typeof v !== "string" || !DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Movements are only accepted for a sane window around today (about 3 years back, 1 year ahead): an absurd date such as
 *  0001-01-01 would make every later stock calculation walk millions of days. */
export function isMovementDate(date: string, now: string = factoryNow().date): boolean {
  return date >= addDays(now, -1100) && date <= addDays(now, 400);
}

/** Only JSON bodies are accepted. A cross-site HTML form cannot send application/json without a CORS preflight,
 *  so this keeps another website from posting to these routes with the browser's cached login. */
export function isJsonRequest(request: Request): boolean {
  return (request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json");
}

/** Reads a JSON request body, at most `max` bytes (413 above that). A body that is not valid JSON gives `null`. */
export async function readJsonBody(request: Request, max = 1_000_000): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  const tooLarge = () => ({ ok: false as const, response: Response.json({ error: "too_large" }, { status: 413 }) });
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > max) return tooLarge();
  const text = await request.text();
  if (text.length > max) return tooLarge();
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: true, body: null };
  }
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

// ---------- inventory and projection ----------

let cache: { at: number; sheets: Awaited<ReturnType<ReturnType<typeof getOrderSource>["read"]>>["sheets"] } | undefined;
async function readSheets() {
  if (cache && Date.now() - cache.at < 10_000) return cache.sheets; // many calls per page load: read the file once
  const workbook = await getOrderSource().read();
  cache = { at: Date.now(), sheets: workbook.sheets };
  return workbook.sheets;
}

export async function loadInventory(date: string, horizonDays: number, lang: ExplainLang = "en"): Promise<InventoryResult> {
  const register = getRegister();
  const settings = getSettings();
  return computeInventory({
    sheets: await readSheets(),
    date,
    movements: listMovements({ to: addDays(date, horizonDays + 14) }),
    params: getAllParams(),
    defaultCoverageDays: settings.lookaheadDays + 1,
    horizonDays,
    lang,
    lineFor: (id) => own(register, id)?.line ?? null,
    cartonCounts: Object.fromEntries(Object.entries(register).flatMap(([id, info]) => (info.cartonCount ? [[id, info.cartonCount]] : []))),
  });
}

const today = () => factoryNow().date;

export async function inventoryResponse(dateParam: string | null, langParam: string | null = null): Promise<ApiResult> {
  const date = dateParam ?? today();
  if (!isDate(date)) return bad("invalid_date");
  if (langParam !== null && langParam !== "sv" && langParam !== "en") return bad("invalid_lang");
  const result = await loadInventory(date, 14, langParam ?? "en");
  const items = result.items.map(({ series: _series, ...item }) => item);
  return { status: 200, body: { date, items, totals: result.totals, problems: result.problems } };
}

export async function projectionResponse(dateParam: string | null, daysParam: string | null): Promise<ApiResult> {
  const date = dateParam ?? today();
  if (!isDate(date)) return bad("invalid_date");
  const days = daysParam === null ? 14 : Number(daysParam);
  if (!Number.isInteger(days) || days < 1 || days > 60) return bad("invalid_days");
  const result = await loadInventory(date, days);
  return {
    status: 200,
    body: {
      date,
      days,
      dates: result.dates,
      items: result.items.map((i) => ({
        id: i.id, name: i.name, stock: i.series.stock, withPlan: i.series.withPlan, target: i.series.target,
        shortageDate: i.shortageDate, excessDate: i.excessDate,
      })),
      problems: result.problems,
    },
  };
}

// ---------- movements ----------

export function movementsResponse(url: URL): ApiResult {
  const productId = url.searchParams.get("productId") ?? undefined;
  const from = url.searchParams.get("from") ?? undefined;
  const to = url.searchParams.get("to") ?? undefined;
  if ((from && !isDate(from)) || (to && !isDate(to))) return bad("invalid_date");
  if (productId && !PRODUCT_ID.test(productId)) return bad("invalid_product");
  return { status: 200, body: { movements: listMovements({ productId, from, to }) } };
}

/** Article numbers on any sheet of the workbook (the "Artikelnr" column), cached with the sheets. */
let idCache: { sheets: unknown; ids: Set<string> } | undefined;
export function articleNumbers(sheets: { rows: Cell[][] }[]): Set<string> {
  if (idCache?.sheets === sheets) return idCache.ids;
  const ids = new Set<string>();
  for (const { rows } of sheets) {
    const h = rows.findIndex((r) => r.some((c) => String(c ?? "").trim().toLowerCase() === "artikelnr"));
    if (h === -1) continue;
    const col = rows[h].findIndex((c) => String(c ?? "").trim().toLowerCase() === "artikelnr");
    for (const r of rows.slice(h + 1)) {
      const id = String(r[col] ?? "").trim();
      if (id) ids.add(id);
    }
  }
  idCache = { sheets, ids };
  return ids;
}

async function productExists(id: string): Promise<boolean> {
  return articleNumbers(await readSheets()).has(id);
}

export async function createMovement(body: unknown): Promise<ApiResult> {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (typeof b.productId !== "string" || !PRODUCT_ID.test(b.productId)) return bad("invalid_product");
  if (!isDate(b.date) || !isMovementDate(b.date)) return bad("invalid_date");
  if (!MOVEMENT_KINDS.includes(b.kind as MovementKind)) return bad("invalid_kind");
  if (!isNum(b.quantity)) return bad("invalid_quantity");
  // Everything but an adjustment is a non-negative amount; a count is the absolute stock.
  if (b.kind !== "adjustment" && b.quantity < 0) return bad("invalid_quantity");
  if (Math.abs(b.quantity) > 10_000_000) return bad("invalid_quantity");
  if (b.note !== undefined && b.note !== null && typeof b.note !== "string") return bad("invalid_note");
  const note = typeof b.note === "string" ? b.note.trim().slice(0, 500) || null : null;
  if (!(await productExists(b.productId))) return bad("unknown_product", 404);
  if (b.kind === "production" && hasProductionCompletion(b.productId, b.date)) return bad("production_already_completed", 409);
  return { status: 201, body: insertMovement({ productId: b.productId, date: b.date, kind: b.kind as MovementKind, quantity: b.quantity, note }) };
}

/** POST /api/production/{productId}/complete: the product was really made; quantity defaults to the latest plan's. */
export async function completeProduction(productId: string, body: unknown): Promise<ApiResult> {
  if (!PRODUCT_ID.test(productId)) return bad("invalid_product");
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (b.date !== undefined && (!isDate(b.date) || !isMovementDate(b.date))) return bad("invalid_date");
  if (b.quantity !== undefined && (!isNum(b.quantity) || b.quantity < 0 || b.quantity > 10_000_000)) return bad("invalid_quantity");
  if (!(await productExists(productId))) return bad("unknown_product", 404);
  const date = (b.date as string | undefined) ?? today();
  let quantity = b.quantity as number | undefined;
  if (quantity === undefined) {
    const run = latestPlanRun();
    const planned = run?.planDate === date ? run.result?.lines.flatMap((l) => l.items).find((i) => i.id === productId) : undefined;
    if (!planned) return bad("no_quantity", 404);
    quantity = planned.quantity;
  }
  return { status: 200, body: { movement: replaceProductionCompletion(productId, date, quantity) } };
}

// ---------- product parameters ----------

export async function updateParams(body: unknown): Promise<ApiResult> {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (typeof b.productId !== "string" || !PRODUCT_ID.test(b.productId)) return bad("invalid_product");
  const changes: Partial<ProductParams> = {};
  for (const key of PARAM_KEYS as readonly ParamKey[]) {
    const v = b[key];
    if (v === undefined) continue;
    if (v !== null && (!isNum(v) || v < 0 || v > 10_000_000)) return bad(`invalid_${key}`);
    if (v !== null && key === "coverageDays" && v < 1) return bad("invalid_coverageDays");
    if (v !== null && (key === "batchSize" || key === "leadTimeDays" || key === "coverageDays") && !Number.isInteger(v)) return bad(`invalid_${key}`);
    if (v !== null && key === "batchSize" && v < 1) return bad("invalid_batchSize");
    changes[key] = v;
  }
  if (!(await productExists(b.productId))) return bad("unknown_product", 404);
  const merged = { ...getParams(b.productId), ...changes };
  if (merged.minLevel !== null && merged.maxLevel !== null && merged.minLevel > merged.maxLevel) return bad("min_exceeds_max");
  return { status: 200, body: { productId: b.productId, params: saveParams(b.productId, changes) } };
}

export { getParams };
