// "Build stock like the planner does": types (contract: docs/stock-building-contracts.md). Cartons only. Pure type module, browser-safe.
import type { Learned } from "./learn-types";
import type { LineId } from "./settings-types";

/** "stock" = make to stock (the plan builds stock); "order" = make to order (only confirmed orders not covered by stock, no safety / reserve / build). */
export type ProductionType = "stock" | "order";
export const PRODUCTION_TYPES: readonly ProductionType[] = ["stock", "order"];

/** The learned production type with its evidence: the share of production runs that start at zero stock. */
export type LearnedProductionType = Learned<ProductionType> & {
  /** Production runs seen (days with Plan > 0). */
  runs: number;
  /** Runs that started with zero (or negative) stock. */
  runsAtZeroStock: number;
  /** runsAtZeroStock / runs (0..1). >= 0.6 = order, < 0.3 = stock, between: suggested by volume and order frequency. */
  shareZero: number;
  /** How the value was decided. */
  basis: "share" | "volume";
};

/** The stock-building parameters of a product (editable, "assumed, confirm" until set). */
export interface BuildParams {
  /** Order-days of demand to hold after production (about 2 to 3). */
  buildDays: Learned<number>;
  /** Friday: share of next week's expected orders held after Friday's production (0..1.5, about 0.9). */
  fridayTarget: Learned<number>;
}
export const BUILD_DAYS_RANGE = { min: 0, max: 10 } as const;
export const FRIDAY_TARGET_RANGE = { min: 0, max: 1.5 } as const;
export const DEFAULT_BUILD_DAYS = 2;
export const DEFAULT_FRIDAY_TARGET = 0.9;

/** Why a make-to-stock / make-to-order product gets this quantity (on plan items; optional so old runs load). */
export interface BuildExplanation {
  type: ProductionType;
  /** The order-days the target covers (demand above 0), with the source of each number. */
  orderDays: { date: string; quantity: number; source: "confirmed" | "estimated" }[];
  /** Cartons of the order-days that are confirmed orders / estimated (same-weekday 4-week average, incl. next week's days). */
  confirmed: number;
  estimated: number;
  /** Part of the target taken from NEXT week's days (estimated), incl. the Friday target. */
  nextWeekPart: number;
  safety: number;
  reserve: number;
  /** Stock after the day's orders, before its own production (Saldo(D)). */
  saldo: number;
  /** target - saldo (before rounding; 0 when nothing is needed). */
  needed: number;
  /** needed rounded UP to whole pallets. */
  rounded: number;
  buildDays: number;
  /** Friday only: the share used for next week's expected orders. */
  fridayTarget?: number;
  /** The text in the UI language (sv/en), e.g. "next 3 order-days 1,420 incl. 600 estimated for next week". Stored in English; localise with explainBuild(b, lang). */
  explanation?: string;
}

/** Metrics of a replay (see backtest.ts). Shares are 0..1; null = nothing to judge. */
export interface Metrics {
  /** Share of product-days where "produce / do not produce" agrees with the planner's Plan. */
  produceAgreement: number | null;
  /** Share of days where both produce and the quantities are within one pallet. */
  withinOnePallet: number | null;
  within20pct: number | null;
  /** Shortage / excess product-days per product-day (saldo below zero / above the max level). */
  shortageRate: number | null;
  excessRate: number | null;
  cartonsEngine: number;
  cartonsPlanner: number;
  /** Product-days compared. */
  n: number;
}

export interface BacktestReport {
  /** ISO week keys "2025-W17". */
  train: { fromWeek: string; toWeek: string };
  holdout: { fromWeek: string; toWeek: string };
  /** The default parameters / the calibrated ones, both on the HOLD-OUT weeks (and `trainBefore` / `trainAfter` on the older weeks). */
  before: Metrics;
  after: Metrics;
  trainBefore: Metrics;
  trainAfter: Metrics;
  byType: { stock: Metrics; order: Metrics };
  byLine: Partial<Record<LineId, Metrics>>;
  /** Calibrated parameters per product (suggestions, never forced over user values). */
  calibrated: { productId: string; productionType: ProductionType; buildDays: number; fridayTarget: number }[];
}

/** Next week's outlook: expected demand and the stock the plan would build. */
export interface OutlookResponse {
  week: { isoWeek: number; monday: string };
  lines: {
    line: LineId;
    weekTotalDemand: number;
    weekTotalBuild: number;
    products: {
      id: string;
      name: string;
      productionType: ProductionType;
      weekDemand: number;
      /** weekDemand = confirmed + estimated (+ adjustment). */
      confirmed: number;
      estimated: number;
      adjustment: number;
      build: number;
      days: { date: string; demand: number; production: number; endStock: number }[];
    }[];
  }[];
  /** "The weekly total is the figure to trust; the daily split is less accurate." (sv/en by `lang`). */
  note: string;
  /** Names of the manual adjustments that were applied. */
  adjustmentsApplied: string[];
}
