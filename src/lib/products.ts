// The product register: facts about each product that the order file does not
// have (line, allergen, brand ...). Entered in the app, keyed by article number.
// Pure functions only; storage lives in db.ts (server) or the browser (trial).
import { LINES, suggestLine, type Line } from "./planning";

export type Unit = "dfp" | "kg"; // dfp = carton (distributionsförpackning)
export const UNITS: Unit[] = ["dfp", "kg"];
export const MARKINGS = ["Konventionell", "EKO"];

export interface ProductInfo {
  line?: Line;
  spec?: string; // pack size, e.g. "150gx6"
  allergen?: string;
  brand?: string;
  marking?: string;
  unit?: Unit;
  kgPerCarton?: number;
}
export type Register = Record<string, ProductInfo>; // key = article number

/** Values filled in from the product name when the register has nothing yet. */
export function defaultsFromName(name: string): ProductInfo {
  const spec = specFromName(name);
  const line = suggestLine(name);
  return {
    line,
    spec,
    marking: /\beko\b/i.test(name) ? "EKO" : "Konventionell",
    unit: line === 2 ? "kg" : "dfp", // the factory's plans count falafel in kg
    kgPerCarton: spec ? kgFromSpec(spec) : undefined,
  };
}

/** "Sevan Hummus Original 275gx6" -> "275gx6"; "Falafel 2kgx2" -> "2kgx2"; "18x90g" -> "18x90g". */
export function specFromName(name: string): string | undefined {
  const m = /(\d+(?:[.,]\d+)?\s*k?g\s*x\s*\d+|\d+\s*x\s*\d+(?:[.,]\d+)?\s*k?g)/i.exec(name);
  if (m) return m[1].replace(/\s+/g, "").replace(/X/g, "x");
  const single = /(\d+(?:[.,]\d+)?\s*k?g)\b/i.exec(name); // one pack size only, e.g. "2,5kg"
  return single ? single[1].replace(/\s+/g, "") : undefined;
}

/** "275gx6" -> 1.65 kg per carton; "2kgx2" -> 4; "18x90g" -> 1.62. */
export function kgFromSpec(spec: string): number | undefined {
  const s = spec.toLowerCase().replace(",", ".");
  let m = /^(\d+(?:\.\d+)?)(k?g)x(\d+)$/.exec(s);
  if (m) return round((Number(m[1]) * Number(m[3])) / (m[2] === "kg" ? 1 : 1000));
  m = /^(\d+)x(\d+(?:\.\d+)?)(k?g)$/.exec(s);
  if (m) return round((Number(m[1]) * Number(m[2])) / (m[3] === "kg" ? 1 : 1000));
  return undefined;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Register values win; empty fields fall back to what the name suggests. */
export function resolveInfo(register: Register, id: string, name: string): ProductInfo {
  const saved = register[id] ?? {};
  const defaults = defaultsFromName(name);
  const out: ProductInfo = { ...defaults };
  for (const [k, v] of Object.entries(saved)) if (v !== undefined && v !== "") (out as Record<string, unknown>)[k] = v;
  return out;
}

/** Quantity as printed: "486 dfp", or "1000 kg (250 dfp)" for products counted in kg. */
export function formatQuantity(cartons: number, info: ProductInfo): string {
  if (info.unit === "kg" && info.kgPerCarton) return `${Math.round(cartons * info.kgPerCarton)} kg (${cartons} dfp)`;
  return `${cartons} dfp`;
}

const text = (v: unknown, max = 60) => (typeof v === "string" ? v.trim().slice(0, max) : undefined) || undefined;

/** Clean untrusted register data (from a form, the browser, or an imported file). Unknown keys are dropped. */
export function sanitizeRegister(input: unknown): Register {
  const out: Register = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const [id, raw] of Object.entries(input as Record<string, unknown>).slice(0, 2000)) {
    if (!/^[\w.-]{1,30}$/.test(id) || !raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const line = Number(r.line);
    const kg = Number(r.kgPerCarton);
    const info: ProductInfo = {
      line: LINES.includes(line as Line) ? (line as Line) : undefined,
      spec: text(r.spec, 30),
      allergen: text(r.allergen),
      brand: text(r.brand),
      marking: text(r.marking, 30),
      unit: UNITS.includes(r.unit as Unit) ? (r.unit as Unit) : undefined,
      kgPerCarton: Number.isFinite(kg) && kg > 0 && kg <= 1000 ? kg : undefined,
    };
    const clean = Object.fromEntries(Object.entries(info).filter(([, v]) => v !== undefined)) as ProductInfo;
    if (Object.keys(clean).length > 0) out[id] = clean;
  }
  return out;
}
