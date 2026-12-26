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
  /** How the value was decided: the cover after the run, the share of runs at zero stock, or (in between) volume and order frequency. */
  basis: "share" | "volume" | "cover";
  /** Median order-days of demand the stock covers after a run (the planner's buffer). */
  coverAfter?: number;
};

/** The stock-building parameters of a product (editable, "assumed, confirm" until set). */
export interface BuildParams {
  /** Order-days of demand to hold after production (about 2 to 3). */
  buildDays: Learned<number>;
  /** Friday: share of next week's expected orders held after Friday's production (0..1.5, about 0.9). */
  fridayTarget: Learned<number>;
}
/** Build days: 1 to 10, in steps of 0.5. */
export const BUILD_DAYS_RANGE = { min: 1, max: 10, step: 0.5 } as const;
export const FRIDAY_TARGET_RANGE = { min: 0, max: 1.5 } as const;
export const DEFAULT_BUILD_DAYS = 2;
/** The produce trigger (make to stock): produce when the stock after today's orders does not cover the demand of the next `triggerDays` order-days. */
export const DEFAULT_TRIGGER_DAYS = 1;
export const TRIGGER_DAYS_RANGE = { min: 0.5, max: 5, step: 0.5 } as const;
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
  /** Which of the product's settings are NOT the user's own (learned, calibrated or default): "assumed, confirm". Names: productionType, buildDays, fridayTarget, triggerDays. */
  assumedFields?: string[];
  /** Friday only: the share used for next week's expected orders. */
  fridayTarget?: number;
  /** Make to stock: the coverage trigger. `triggered` = the stock after today's orders (saldo) is below `triggerDemand` (+ safety + reserve), the demand of the next `triggerDays` order-days. Without it nothing is produced, however low the target. */
  triggerDays?: number;
  triggerDemand?: number;
  triggered?: boolean;
  /** The text in the UI language (sv/en), e.g. "next 3 order-days 1,420 incl. 600 estimated for next week". Stored in English; localise with explainBuild(b, lang). */
  explanation?: string;
}

/** Metrics of a replay (see backtest.ts). Shares are 0..1; null = nothing to judge. */
export interface Metrics {
  /** Share of product-days (with any orders, Plan or engine production) where "produce / do not produce" agrees with the planner's Plan. */
  produceAgreement: number | null;
  /** Of the days the PLANNER produced: the share where the engine's quantity is within one pallet of the planner's (an engine 0 is a miss). */
  withinOnePallet: number | null;
  /** Of the days the planner produced: within 20 % of the planner's quantity. */
  within20pct: number | null;
  /** Engine: share of order-days whose orders were short (saldo below zero) / of days above the max level, when the engine's own production is applied day by day. */
  shortageRate: number | null;
  excessRate: number | null;
  /** The same two rates for the planner's actual production, for comparison. */
  plannerShortageRate: number | null;
  plannerExcessRate: number | null;
  /** Cartons the engine makes on ITS OWN stock trajectory (so its volume is comparable: what it would really produce) / the planner's Plan, over the same days. */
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
  /** before = the existing coverage rule, after = the stock-build rule with the calibrated parameters; hold-out weeks. */
  before: Metrics;
  after: Metrics;
  /** The same on the older (training) weeks the parameters were calibrated on. */
  trainBefore: Metrics;
  trainAfter: Metrics;
  /** The stock-build rule with the learned defaults, not calibrated (hold-out / train): what calibration adds. */
  defaults: Metrics;
  trainDefaults: Metrics;
  /** `coverage` = the products for which the old coverage rule imitated the planner best (calibration kept it). */
  byType: { stock: Metrics; order: Metrics; coverage: Metrics };
  byLine: Partial<Record<LineId, Metrics>>;
  /** Calibrated parameters per product (suggestions, never forced over user values). */
  /** Hold-out numbers per product (calibrated rule): the 10 largest errors are `topErrors`; the whole list is for diagnostics and is not stored with the settings. */
  byProduct?: { /** the product had no line: the default line is used in the backtest */ lineDefaulted?: boolean; productId: string; productionType: ProductionType; /** the old coverage rule imitated this product best */ coverage: boolean; line: LineId | null; n: number; produceAgreement: number | null; cartonsEngine: number; cartonsPlanner: number; buildDays: number; fridayTarget: number; triggerDays: number }[];
  /** The 10 products with the largest absolute difference between the engine's and the planner's cartons on the hold-out weeks (calibrated rule). */
  topErrors?: { productId: string; productionType: ProductionType; coverage: boolean; line: LineId | null; engine: number; planner: number }[];
  /** What the hold-out says to use: "calibrated" only when the calibrated stock-build rule beats BOTH the learned defaults and the old coverage rule on the weeks it never saw
   *  (produce agreement, by more than 1 point); else "defaults" (the learned defaults beat the coverage rule) or "coverage" (keep the old rule: building did not help). */
  recommendation: "calibrated" | "defaults" | "coverage";
  /** Products with no line (neither the register nor the name rules give one): kept in the backtest on the default line 1 and counted here; the Register shows them with a "no line" warning. */
  productsWithoutLine?: number;
  /** Their share (0..1) of the planner's cartons on the hold-out weeks. */
  productsWithoutLineCartonShare?: number;
  /** Products whose calibrated trigger / build days / Friday target sat at the edge of its range and were demoted to the coverage rule. */
  edgeDemoted?: number;
  /** Weeks at the end of the file left out because they are not filled in yet (their Plan is far below the weeks before). */
  excludedWeeks?: string[];
  calibrated: { productId: string; productionType: ProductionType; /** true = keep the old coverage rule for this product (no production type) */ coverage: boolean; buildDays: number; fridayTarget: number; triggerDays: number; minNeed: number }[];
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
