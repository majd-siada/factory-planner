// Contracts for the PPIC batch: capacity & shifts, forecast adjustments, allergen sequencing, KPIs.
// Types and constants only (no logic), so the browser and the server can import them.
// Everything is counted in cartons (dfp); pallets = cartons / the register's cartonCount.
// Settings live in the BROWSER (localStorage + JSON export/import); the server never stores them.
import type { LearnedStore } from "./learn-types";

import type { PlanItem } from "./planning";

/** Production lines. 5 = "Hinkar" (buckets): standalone, no group, outside the hummus capacity; it has its OWN shifts and pallets per shift. */
export type LineId = 1 | 2 | 3 | 4 | 5;
export const LINE_IDS: readonly LineId[] = [1, 2, 3, 4, 5];
export type ShiftCount = 1 | 2;
export type ShiftName = "day" | "evening"; // Day plan / Kväll plan

// ---------- capacity ----------

export interface LineCapacity {
  /** Shifts the line runs by default. */
  shifts: ShiftCount;
  /** Pallets one shift can make. null = NOT ENTERED (never invented): the UI shows "enter capacity". */
  palletsPerShift: number | null;
  /** Per-date override of the shift count, YYYY-MM-DD -> 1 | 2. */
  shiftOverrides: Record<string, ShiftCount>;
}
export interface CapacitySettings {
  lines: Record<LineId, LineCapacity>;
}
/** Defaults: line 1 one shift, line 2 two shifts, lines 3, 4 and 5 (Hinkar, its own row) one shift. No capacity numbers (null = not entered). */
export const DEFAULT_CAPACITY: CapacitySettings = {
  lines: {
    1: { shifts: 1, palletsPerShift: null, shiftOverrides: {} },
    2: { shifts: 2, palletsPerShift: null, shiftOverrides: {} },
    3: { shifts: 1, palletsPerShift: null, shiftOverrides: {} },
    4: { shifts: 1, palletsPerShift: null, shiftOverrides: {} },
    5: { shifts: 1, palletsPerShift: null, shiftOverrides: {} },
  },
};

// ---------- forecast adjustments ----------

export type AdjustmentScope = { type: "product"; id: string } | { type: "line"; line: LineId };
export interface Adjustment {
  id: string;
  scope: AdjustmentScope;
  /** percent: +20 means +20% of the forecast day; absolute: +/- cartons per day over the range. */
  mode: "percent" | "absolute";
  value: number;
  from: string; // YYYY-MM-DD, inclusive
  to: string; // YYYY-MM-DD, inclusive
  /** Shown in every explanation sentence, e.g. "promotion". */
  reason: string;
}
export interface AppliedAdjustment {
  adjustmentId: string;
  /** Change in cartons over the forecast days it touched (signed). */
  delta: number;
  /** e.g. "+20% promotion" / "-50 cartons/day holiday". */
  label: string;
}

// ---------- everything the browser keeps ----------

export interface ShiftMove {
  date: string;
  productId: string;
  shift: ShiftName;
}
export interface AllergenOrderOverride {
  date: string;
  line: LineId;
  shift: ShiftName;
  /** Article numbers in the order the planner wants. */
  order: string[];
}
/** The planner's FINAL quantity for a product on a date (cartons, a non-negative WHOLE number). It replaces the engine's suggestion on the plan,
 *  the shift split / capacity, the plan total, the PDF and the KPI "planned vs need"; the suggestion itself is never changed. Removing the entry
 *  removes the override. At most one entry per date + product. */
export interface FinalQuantity {
  date: string;
  productId: string;
  quantity: number;
}
export interface AppSettings {
  capacity: CapacitySettings;
  adjustments: Adjustment[];
  shiftMoves: ShiftMove[];
  allergenOrderOverrides: AllergenOrderOverride[];
  /** Final plan override. Optional so settings saved before it existed still load: missing = none (sanitizeSettings always fills it). */
  finalQuantities?: FinalQuantity[];
  /** "Learn from history": the last learning result with the user's / accepted values (browser-only, in the JSON export). Optional: old settings load without it. */
  learned?: LearnedStore;
}
export const DEFAULT_SETTINGS: AppSettings = { capacity: DEFAULT_CAPACITY, adjustments: [], shiftMoves: [], allergenOrderOverrides: [], finalQuantities: [] };
export const MAX_FINAL_QUANTITIES = 5000;
export const MAX_FINAL_QUANTITY = 10_000_000;

/** POST /api/settings/validate -> 200 { settings } | 422 { errors }. `path` like "capacity.lines.1.palletsPerShift" or "adjustments.2.value". */
export type SettingsErrorCode = "invalid" | "required" | "negative" | "not_number" | "not_whole" | "bad_date" | "range" | "duplicate" | "too_many";
export interface SettingsError {
  path: string;
  code: SettingsErrorCode;
}

// ---------- plan response: shifts, allergen order, line 5 (all OPTIONAL: old runs must load) ----------

export interface AllergenOrder {
  /** Article numbers in the suggested running order, per shift. */
  day: string[];
  evening: string[];
  /** Allergen changes between consecutive products, per shift. */
  changes: { day: number; evening: number };
  /** Allergen changes in the order before sequencing, per shift. */
  before: { day: number; evening: number };
  /** Plain-language reason (sv/en by request language). */
  explanation: string;
}
export interface LineShifts {
  line: LineId;
  count: ShiftCount;
  /** null = not entered. */
  palletsPerShift: number | null;
  day: PlanItem[];
  evening: PlanItem[];
  usedPallets: { day: number; evening: number };
  /** Cartons planned per shift (the sum of the items' quantities). Capacity itself is in pallets: the carton size differs per product. */
  usedCartons: { day: number; evening: number };
  /** Over capacity: the quantity is NEVER dropped; the warning says how much is over. */
  over: boolean;
  /** Pallets that do not fit (0 when not over). */
  overBy: number;
  /** Pallets per shift x shifts; null = not entered. */
  capacityPallets: number | null;
  /** "over_capacity" | "capacity_not_entered" | null. Hinkar (5) has its own capacity like every line. */
  warning: "over_capacity" | "capacity_not_entered" | null;
  /** Pallets still free (0 when over or when capacity is not entered). */
  spare: number;
  /** SUGGESTIONS to use spare capacity (never added silently). */
  fillSuggestions: PlanItem[];
  allergenOrder: AllergenOrder;
  /** Article numbers on this line whose pallet size is NOT in the register (the assumed fallback was used): flag "assumed, confirm" and link to the register. */
  assumedPallets: string[];
  /** Plain-language capacity line, e.g. "Day 18 of 20 pallets; evening 6 of 20; spare 14" (sv/en). */
  explanation?: string;
}
export interface PlanPpicExtras {
  shifts?: LineShifts[];
  adjustmentsApplied?: { adjustmentId: string; productId: string; label: string }[];
}
/** Request additions on POST /api/trial/plan (multipart): `settings` = JSON AppSettings, validated server-side, never stored. */
export interface PlanPpicRequestExtras {
  settings?: string;
}

// ---------- KPIs (computeKpis, POST/GET /api/kpi) ----------

export interface KpiQuery {
  fromDate: string;
  toDate: string;
  line?: LineId;
}
export type ByKey = Record<string, number>;
export interface KpiShortageRow {
  date: string;
  productId: string;
  line: LineId | null;
  /** Cartons not covered by stock + Plan (the negative Saldo). */
  unmet: number;
}
export interface KpiResult {
  query: KpiQuery;
  /** The workbook's Plan cells ARE the production; shortage = orders not covered by stock + Plan. */
  shortages: { count: number; byLine: ByKey; byWeek: ByKey; rows: KpiShortageRow[]; explanation: string };
  excessDays: { count: number; byLine: ByKey; byWeek: ByKey; explanation: string };
  notProducedCartons: { total: number; byLine: ByKey; byWeek: ByKey; explanation: string };
  plannedVsRequired: { byWeek: Record<string, { planned: number; required: number }>; byLine: Record<string, { planned: number; required: number }>; explanation: string };
  utilisation: {
    byLine: Record<string, { pallets: number; capacityPallets: number | null; pct: number | null }>;
    byDate: { date: string; line: LineId; pallets: number; capacityPallets: number | null; pct: number | null }[];
    explanation: string;
  };
  /** Same-weekday 4-week average vs actual orders. */
  forecastAccuracy: { byWeek: ByKey; byLine: ByKey; wape: number | null; mape: number | null; /** 100 - wape, clamped to 0..100 (null when there is nothing to judge): "Forecast accuracy 91 %". */ accuracyPct: number | null; /** Same per ISO week / per line (max(0, 100 - WAPE), 1 decimal); a key is missing when it has no orders to judge. */ accuracyPctByWeek: ByKey; accuracyPctByLine: ByKey; explanation: string };
  /** % of engine suggestions within ONE PALLET of the planner's Plan. */
  planMatchPct: { byWeek: ByKey; byLine: ByKey; overall: number | null; explanation: string };
}
