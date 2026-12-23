// "Learn from history": the types (contract: docs/learn-from-history-contracts.md). Everything in cartons unless a field says pallets.
// Pure type module, browser-safe. A learned value is a SUGGESTION (`source: "learned"`, shown as "assumed, confirm"); a value the user typed or
// accepted has `source: "user"` and is NEVER overwritten by a later learning run.
import type { Problem } from "./planning";
import type { BacktestReport, LearnedProductionType } from "./stock-build-types";
import type { LineId } from "./settings-types";

export type LearnSource = "user" | "learned";

/** What a learned value is based on. */
export interface LearnEvidence {
  /** Week sheets that contributed. */
  weeks: number;
  min?: number;
  median?: number;
  max?: number;
  /** Number of observations (production events, count events ...) behind the value. */
  events?: number;
}

/** Why a learned value is not reliable. Codes, so the UI can translate them (see `explainLearned`). */
export type LearnReason = "too_few_events" | "too_few_weeks" | "no_data" | "no_pattern" | "inactive";
// no_pattern: the production quantities show no pallet pattern (not multiples of one plausible size), so no size is suggested.

export interface Learned<T> {
  /** null = nothing could be learned (see `reason`). */
  value: T | null;
  source: LearnSource;
  evidence?: LearnEvidence;
  /** false = too thin to trust (events < minEventsReliable ...): shown as such, never silently used as if sure. */
  reliable: boolean;
  reason?: LearnReason;
}

/** The product parameters that can be learned (and accepted). */
export type LearnedProductField = "line" | "palletSize" | "reserve" | "safety" | "maxLevel" | "buildDays" | "fridayTarget" | "triggerDays" | "productionType";
/** The line capacity parameters that can be learned (and accepted). */
export type LearnedLineField = "palletsPerShift" | "shiftsDefault";

export interface LearnedProduct {
  /** Article number. */
  id: string;
  /** The FULL name from the sheet (digits allowed). */
  name: string;
  line: Learned<LineId>;
  /** From the name, e.g. "275gx6". */
  spec?: string;
  kgPerCarton?: number;
  /** ISO week keys "2025-W17" of the first / last week sheet the product has ORDERS or production in. */
  firstSeenWeek: string;
  lastSeenWeek: string;
  /** false = no orders for `inactiveAfterWeeks` weeks (never deleted; reappearing makes it active again). */
  active: boolean;
  /** Not in the register / the stored learning before this load (a warning chip, never blocking). */
  isNew: boolean;
  palletSize: Learned<number>;
  reserve: Learned<number>;
  safety: Learned<number>;
  maxLevel: Learned<number>;
  /** Weekdays (0 = Sunday ... 6 = Saturday) on which the product is usually produced (share of its production weeks >= 40 %). */
  productionWeekdays: number[];
  /** Weeks in the window with any production of this product. */
  weeksWithProduction: number;
  /** Stock building (optional: stores made before it load): make to stock / make to order, build days, Friday target. */
  productionType?: LearnedProductionType;
  buildDays?: Learned<number>;
  fridayTarget?: Learned<number>;
  /** Make to stock: produce when the stock after the day's orders does not cover the next `triggerDays` order-days (0.5 to 5). */
  triggerDays?: Learned<number>;
}

export interface LearnedLine {
  line: LineId;
  /** Cartons produced per day on the line (days with production), typical = median, max = the largest. */
  typicalCartonsPerDay: number;
  maxCartonsPerDay: number;
  /** Per shift on days with two shifts (cartons). */
  perShift?: { typical: number; max: number };
  /** Same in pallets (cartons / the product's pallet size). */
  typicalPalletsPerShift?: number;
  maxPalletsPerShift?: number;
  /** Suggestion for the capacity table. NEVER applied until accepted or typed. */
  palletsPerShift: Learned<number>;
  shiftsDefault: Learned<1 | 2>;
  /** Share (0..1) of the line's production days that look like two-shift days. */
  shareTwoShiftDays: number;
  /** Information only (the net-requirement group choice stays the rule). */
  groupByWeekday: { weekday: number; group: string; share: number }[];
}

export interface Seasonality {
  /** Average cartons ordered per ISO week number (1..53) over the years in the window. Information only. */
  byWeek: { isoWeek: number; avgCartons: number }[];
}

export interface LearnChange {
  id: string;
  field: string;
  from: string | number | null;
  to: string | number | null;
}

export interface LearnSummary {
  newProducts: string[];
  stoppedProducts: string[];
  reactivated: string[];
  changed: LearnChange[];
}

export interface LearnResult {
  products: LearnedProduct[];
  lines: LearnedLine[];
  seasonality: Seasonality;
  weeksRead: number;
  /** ISO week keys "2025-W17" .. "2027-W01". */
  firstWeek: string;
  lastWeek: string;
  summary: LearnSummary;
  warnings: Problem[];
}

export interface LearnSettings {
  /** No orders for this many weeks = inactive (1..260). */
  inactiveAfterWeeks: number;
  /** Fewer observations than this = reliable false. */
  minEventsReliable: number;
}
export const DEFAULT_LEARN_SETTINGS: LearnSettings = { inactiveAfterWeeks: 26, minEventsReliable: 4 };
export const MAX_LEARNED_PRODUCTS = 20_000;
export const MAX_LEARN_WEEKS = 260;

/** What is kept in the browser with the other settings (`AppSettings.learned`) and in the JSON export/import: the last learning result
 *  (user / accepted values inside it have `source: "user"`). Optional in AppSettings: old settings without it load. */
export interface LearnedStore {
  version: 1;
  /** ISO time of the last learning run. */
  learnedAt: string;
  settings: LearnSettings;
  products: LearnedProduct[];
  lines: LearnedLine[];
  seasonality: Seasonality;
  weeksRead: number;
  firstWeek: string;
  lastWeek: string;
  /** The last backtest (older weeks calibrated, the most recent weeks judged; see backtest.ts), without the per-product list. Optional: stores made before it load. */
  backtest?: StoredBacktest;
}

/** A backtest report as it is kept with the settings: the numbers, not the per-product calibration (that is written into the learned values by `applyCalibration`). */
export type StoredBacktest = Omit<BacktestReport, "calibrated"> & { ranAt: string };

/** Values the user typed in the register / capacity table (they win over anything learned; `mergeLearned` marks them `source: "user"`). */
export interface UserValues {
  products?: Record<string, Partial<Record<LearnedProductField, number>>>;
  lines?: Partial<Record<LineId, Partial<Record<LearnedLineField, number>>>>;
}

/** What `acceptLearned` turns into a user value. */
export type AcceptKey = { kind: "product"; id: string; field: LearnedProductField } | { kind: "line"; line: LineId; field: LearnedLineField };
