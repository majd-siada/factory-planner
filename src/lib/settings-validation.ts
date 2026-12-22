// Validation of the settings the browser keeps and sends (AppSettings). ONE module for the client (import/export,
// forms) and the server (POST /api/settings/validate, plan and KPI requests). Pure. Nothing is invented: a missing
// capacity stays null, missing parts are the defaults.
import { isValidDate } from "./dates";
import { sanitizeLearned } from "./learn-validation";
import { MAX_FINAL_QUANTITIES, MAX_FINAL_QUANTITY, DEFAULT_CAPACITY, DEFAULT_SETTINGS, LINE_IDS, type Adjustment, type AllergenOrderOverride, type AppSettings, type CapacitySettings, type LineCapacity, type LineId, type SettingsError, type SettingsErrorCode, type ShiftCount, type ShiftMove } from "./settings-types";

const MAX_ADJUSTMENTS = 500;
const MAX_MOVES = 5000;
const MAX_ORDERS = 1000;
const MAX_OVERRIDES = 800; // per line: about two years of per-date overrides
const MAX_ORDER_LEN = 500;
const PRODUCT_ID = /^[\w.-]{1,30}$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const own = (o: Record<string, unknown>, k: string) => (Object.hasOwn(o, k) ? o[k] : undefined);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** Validate and clean AppSettings. `errors` lists every problem with a path; `settings` is the cleaned result (defaults where invalid). */
export function sanitizeSettings(input: unknown): { settings: AppSettings; errors: SettingsError[] } {
  const errors: SettingsError[] = [];
  const err = (path: string, code: SettingsErrorCode) => errors.push({ path, code });
  const settings: AppSettings = clone(DEFAULT_SETTINGS);
  if (input === undefined || input === null) return { settings, errors };
  if (!isObj(input)) {
    err("", "invalid");
    return { settings, errors };
  }

  // ---- capacity ----
  const cap = own(input, "capacity");
  if (cap !== undefined) {
    const lines = isObj(cap) ? own(cap, "lines") : undefined;
    if (!isObj(cap) || (lines !== undefined && !isObj(lines))) err("capacity", "invalid");
    else if (lines !== undefined) {
      for (const key of Object.keys(lines)) {
        const line = Number(key);
        if (!LINE_IDS.includes(line as LineId)) {
          err(`capacity.lines.${key}`, "invalid");
          continue;
        }
        const raw = lines[key];
        const base: LineCapacity = clone(DEFAULT_CAPACITY.lines[line as LineId]);
        if (!isObj(raw)) {
          err(`capacity.lines.${key}`, "invalid");
          continue;
        }
        const shifts = own(raw, "shifts");
        if (shifts !== undefined) {
          if (shifts === 1 || shifts === 2) base.shifts = shifts as ShiftCount;
          else err(`capacity.lines.${key}.shifts`, "invalid");
        }
        const pallets = own(raw, "palletsPerShift");
        if (pallets !== undefined && pallets !== null) {
          if (typeof pallets !== "number" || !Number.isFinite(pallets)) err(`capacity.lines.${key}.palletsPerShift`, "not_number");
          else if (pallets <= 0) err(`capacity.lines.${key}.palletsPerShift`, "negative");
          else if (pallets > 10_000) err(`capacity.lines.${key}.palletsPerShift`, "range");
          else base.palletsPerShift = pallets;
        }
        const overrides = own(raw, "shiftOverrides");
        if (overrides !== undefined) {
          if (!isObj(overrides)) err(`capacity.lines.${key}.shiftOverrides`, "invalid");
          else if (Object.keys(overrides).length > MAX_OVERRIDES) err(`capacity.lines.${key}.shiftOverrides`, "too_many");
          else
            for (const [date, v] of Object.entries(overrides)) {
              if (!isValidDate(date)) err(`capacity.lines.${key}.shiftOverrides.${date}`, "bad_date");
              else if (v !== 1 && v !== 2) err(`capacity.lines.${key}.shiftOverrides.${date}`, "invalid");
              else base.shiftOverrides[date] = v;
            }
        }
        (settings.capacity as CapacitySettings).lines[line as LineId] = base;
      }
    }
  }

  // ---- adjustments ----
  const adjustments = own(input, "adjustments");
  if (adjustments !== undefined) {
    if (!Array.isArray(adjustments)) err("adjustments", "invalid");
    else if (adjustments.length > MAX_ADJUSTMENTS) err("adjustments", "too_many");
    else {
      const ids = new Set<string>();
      adjustments.forEach((raw, i) => {
        const at = (f: string) => `adjustments.${i}.${f}`;
        if (!isObj(raw)) return err(`adjustments.${i}`, "invalid");
        let ok = true;
        const bad = (f: string, code: SettingsErrorCode) => {
          err(at(f), code);
          ok = false;
        };
        const id = own(raw, "id");
        if (typeof id !== "string" || id.trim() === "") bad("id", "required");
        else if (id.length > 60) bad("id", "invalid");
        else if (ids.has(id)) bad("id", "duplicate");
        const scope = own(raw, "scope");
        let cleanScope: Adjustment["scope"] | undefined;
        if (isObj(scope) && scope.type === "product" && typeof scope.id === "string" && PRODUCT_ID.test(scope.id)) cleanScope = { type: "product", id: scope.id };
        else if (isObj(scope) && scope.type === "line" && LINE_IDS.includes(scope.line as LineId)) cleanScope = { type: "line", line: scope.line as LineId };
        else bad("scope", "invalid");
        const mode = own(raw, "mode");
        if (mode !== "percent" && mode !== "absolute") bad("mode", "invalid");
        const value = own(raw, "value");
        if (typeof value !== "number" || !Number.isFinite(value)) bad("value", "not_number");
        else if ((mode === "percent" && (value < -100 || value > 1000)) || Math.abs(value) > 10_000_000) bad("value", "range");
        const from = own(raw, "from");
        const to = own(raw, "to");
        if (!isValidDate(from)) bad("from", "bad_date");
        if (!isValidDate(to)) bad("to", "bad_date");
        else if (isValidDate(from) && to < from) bad("to", "range");
        const reason = own(raw, "reason");
        if (reason !== undefined && (typeof reason !== "string" || reason.length > 80)) bad("reason", "invalid");
        if (ok && typeof id === "string") {
          ids.add(id);
          settings.adjustments.push({ id, scope: cleanScope!, mode: mode as Adjustment["mode"], value: value as number, from: from as string, to: to as string, reason: typeof reason === "string" ? reason.trim() : "" });
        } else if (typeof id === "string") ids.add(id);
      });
    }
  }

  // ---- shift moves ----
  const moves = own(input, "shiftMoves");
  if (moves !== undefined) {
    if (!Array.isArray(moves)) err("shiftMoves", "invalid");
    else if (moves.length > MAX_MOVES) err("shiftMoves", "too_many");
    else
      moves.forEach((raw, i) => {
        if (!isObj(raw)) return err(`shiftMoves.${i}`, "invalid");
        let ok = true;
        if (!isValidDate(raw.date)) (err(`shiftMoves.${i}.date`, "bad_date"), (ok = false));
        if (typeof raw.productId !== "string" || !PRODUCT_ID.test(raw.productId)) (err(`shiftMoves.${i}.productId`, "invalid"), (ok = false));
        if (raw.shift !== "day" && raw.shift !== "evening") (err(`shiftMoves.${i}.shift`, "invalid"), (ok = false));
        if (ok) settings.shiftMoves.push({ date: raw.date as string, productId: raw.productId as string, shift: raw.shift as ShiftMove["shift"] });
      });
  }

  // ---- allergen order overrides ----
  const orders = own(input, "allergenOrderOverrides");
  if (orders !== undefined) {
    if (!Array.isArray(orders)) err("allergenOrderOverrides", "invalid");
    else if (orders.length > MAX_ORDERS) err("allergenOrderOverrides", "too_many");
    else
      orders.forEach((raw, i) => {
        if (!isObj(raw)) return err(`allergenOrderOverrides.${i}`, "invalid");
        let ok = true;
        if (!isValidDate(raw.date)) (err(`allergenOrderOverrides.${i}.date`, "bad_date"), (ok = false));
        if (!LINE_IDS.includes(raw.line as LineId)) (err(`allergenOrderOverrides.${i}.line`, "invalid"), (ok = false));
        if (raw.shift !== "day" && raw.shift !== "evening") (err(`allergenOrderOverrides.${i}.shift`, "invalid"), (ok = false));
        if (!Array.isArray(raw.order) || raw.order.length > MAX_ORDER_LEN || !raw.order.every((x) => typeof x === "string" && PRODUCT_ID.test(x))) (err(`allergenOrderOverrides.${i}.order`, "invalid"), (ok = false));
        if (ok) settings.allergenOrderOverrides.push({ date: raw.date as string, line: raw.line as LineId, shift: raw.shift as AllergenOrderOverride["shift"], order: [...new Set(raw.order as string[])] });
      });
  }

  // ---- final plan override (cartons, non-negative whole; one per date + product) ----
  const finals = own(input, "finalQuantities");
  if (finals !== undefined) {
    if (!Array.isArray(finals)) err("finalQuantities", "invalid");
    else if (finals.length > MAX_FINAL_QUANTITIES) err("finalQuantities", "too_many");
    else {
      const seen = new Set<string>();
      finals.forEach((raw, i) => {
        if (!isObj(raw)) return err(`finalQuantities.${i}`, "invalid");
        let ok = true;
        const bad = (k: string, c: SettingsErrorCode) => (err(`finalQuantities.${i}.${k}`, c), (ok = false));
        const date = own(raw, "date");
        const productId = own(raw, "productId");
        const q = own(raw, "quantity");
        if (!isValidDate(date)) bad("date", "bad_date");
        if (typeof productId !== "string" || !PRODUCT_ID.test(productId)) bad("productId", "invalid");
        if (typeof q !== "number" || !Number.isFinite(q)) bad("quantity", "not_number");
        else if (q < 0) bad("quantity", "negative");
        else if (!Number.isInteger(q)) bad("quantity", "not_whole");
        else if (q > MAX_FINAL_QUANTITY) bad("quantity", "range");
        if (!ok) return;
        const key = `${date}|${productId}`;
        if (seen.has(key)) return err(`finalQuantities.${i}`, "duplicate");
        seen.add(key);
        settings.finalQuantities!.push({ date: date as string, productId: productId as string, quantity: q as number });
      });
    }
  }

  // ---- learned from history (the stored learning result; user / accepted values inside it) ----
  const learnedIn = own(input, "learned");
  if (learnedIn !== undefined && learnedIn !== null) {
    const l = sanitizeLearned(learnedIn);
    errors.push(...l.errors);
    if (l.learned) settings.learned = l.learned;
  }
  return { settings, errors };
}
