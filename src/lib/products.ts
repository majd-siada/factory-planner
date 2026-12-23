// The product register: facts about each product that the order file does not
// have (line, allergen, brand ...). Entered in the app, keyed by article number.
// Pure functions only; storage lives in db.ts (server) or the browser (trial).
import type { ProductionType } from "./stock-build-types";
import { LINES, suggestLine, type Line } from "./planning";
import { validateCell } from "./register-validation";
import type { RegisterField } from "./register-types";

export type Unit = "dfp" | "kg"; // dfp = carton (distributionsförpackning)
export const UNITS: Unit[] = ["dfp", "kg"];
export const MARKINGS = ["Konventionell", "EKO"];

export interface ProductInfo {
  name?: string; // register name: any text, digits allowed
  cartonCount?: number;
  group?: string; // production group on lines 1 and 2, e.g. "Small", "Medium/Large"
  flexible?: boolean; // always on the plan, never decides a day's group (e.g. 10 kg hummus)
  reserve?: number; // strategic reserve in cartons (the server stores it in product_params)
  line?: Line;
  spec?: string; // pack size, e.g. "150gx6"
  allergen?: string;
  brand?: string;
  marking?: string;
  unit?: Unit;
  kgPerCarton?: number;
  productionType?: ProductionType;
  buildDays?: number;
  fridayTarget?: number;
  triggerDays?: number;
}
export type Register = Record<string, ProductInfo>; // key = article number

/** Own entry only: an article number like "constructor" or "toString" must not resolve to an inherited member. */
export function own(register: Register, id: string): ProductInfo | undefined {
  return Object.hasOwn(register, id) ? register[id] : undefined;
}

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
    ...hummusGroup(name, line, spec),
    ...falafelGroup(name, line, spec),
  };
}

/** Grams in ONE consumer unit of a spec: "150gx6" -> 150, "2kgx2" -> 2000, "18x90g" -> 90, "10kg" -> 10000. */
export function unitGrams(spec: string): number | undefined {
  const s = spec.toLowerCase().replace(",", ".");
  let m = /^(\d+(?:\.\d+)?)(k?g)x\d+$/.exec(s);
  if (m) return Number(m[1]) * (m[2] === "kg" ? 1000 : 1);
  m = /^\d+x(\d+(?:\.\d+)?)(k?g)$/.exec(s);
  if (m) return Number(m[1]) * (m[2] === "kg" ? 1000 : 1);
  m = /^(\d+(?:\.\d+)?)(k?g)$/.exec(s);
  return m ? Number(m[1]) * (m[2] === "kg" ? 1000 : 1) : undefined;
}

/** ASSUMED default for falafel (line 2): pack 2x2 (e.g. "2kgx2") = "Large", every other falafel = "Small". Editable per product. */
export const FALAFEL_LARGE = "Large";
export const FALAFEL_SMALL = "Small";
function falafelGroup(name: string, line: Line | undefined, spec: string | undefined): { group?: string } {
  if (line !== 2 || !/falafel/i.test(name)) return {};
  const m = spec ? /^(\d+(?:[.,]\d+)?)kgx(\d+)$/i.exec(spec.replace(/\s/g, "")) : null;
  return { group: m && Number(m[1].replace(",", ".")) === 2 && Number(m[2]) === 2 ? FALAFEL_LARGE : FALAFEL_SMALL };
}

/** ASSUMED defaults for hummus (line 1): up to 200 g = "Small", 275 g and up (10 kg too) = "Medium/Large". No default "flexible". */
export const HUMMUS_SMALL = "Small";
export const HUMMUS_LARGE = "Medium/Large";
function hummusGroup(name: string, line: Line | undefined, spec: string | undefined): { group?: string; flexible?: boolean } {
  if (line !== 1 || !/hummus/i.test(name) || !spec) return {};
  const g = unitGrams(spec);
  if (g === undefined) return {};
  if (g <= 200) return { group: HUMMUS_SMALL };
  if (g >= 275) return { group: HUMMUS_LARGE };
  return {};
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
  const saved = own(register, id) ?? {};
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
    if (!/^[\w.-]{1,30}$/.test(id) || id === "__proto__" || !raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const line = Number(r.line);
    const kg = Number(r.kgPerCarton);
    const cell = (field: RegisterField) => {
      const c = validateCell(field, r[field]);
      return c.ok ? c.value : undefined;
    };
    const info: ProductInfo = {
      name: text(r.name, 120),
      cartonCount: cell("cartonCount") as number | undefined,
      group: cell("group") as string | undefined,
      flexible: cell("flexible") as boolean | undefined,
      reserve: cell("reserve") as number | undefined,
      line: LINES.includes(line as Line) ? (line as Line) : undefined,
      spec: text(r.spec, 30),
      allergen: text(r.allergen),
      brand: text(r.brand),
      marking: text(r.marking, 30),
      unit: UNITS.includes(r.unit as Unit) ? (r.unit as Unit) : undefined,
      kgPerCarton: Number.isFinite(kg) && kg > 0 && kg <= 1000 ? kg : undefined,
      productionType: cell("productionType") as ProductionType | undefined,
      buildDays: cell("buildDays") as number | undefined,
      fridayTarget: cell("fridayTarget") as number | undefined,
      triggerDays: cell("triggerDays") as number | undefined,
    };
    const clean = Object.fromEntries(Object.entries(info).filter(([, v]) => v !== undefined)) as ProductInfo;
    if (Object.keys(clean).length > 0) out[id] = clean;
  }
  return out;
}
