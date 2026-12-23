// The day-by-day simulation behind the "Next week outlook": from the plan date to the end of next week, with the stock-build rule (pure, browser-safe).
import { applyAdjustments } from "./adjustments";
import type { Adjustment } from "./settings-types";
import { weekdayOf } from "./dates";
import type { DemandDay } from "./inventory";
import type { LineId } from "./settings-types";
import { requirementFor, resolveBuild, type BuildSetting } from "./stock-build";

/** Days simulated: from the plan date to the end of next week (at most 14 days) plus the order-days the last build looks at. */
export const OUTLOOK_SERIES_DAYS = 40;

export interface OutlookDay {
  date: string;
  /** Expected demand after the manual adjustments. */
  demand: number;
  source: "confirmed" | "estimated";
  /** Adjusted demand minus unadjusted. */
  adjustment: number;
  /** What the plan would make that day (working days only). */
  production: number;
  /** Stock at the end of the day, after its own production. */
  endStock: number;
}

export function simulateOutlook(input: {
  date: string;
  /** Stock at the start of the plan date (incoming receipts included). */
  onHand: number;
  buildSetting: BuildSetting | undefined;
  safety: number;
  reserve: number;
  batchSize: number;
  capacity: number | null;
  series: DemandDay[];
  adjustments: Adjustment[];
  id: string;
  line: LineId | null;
  lang: "en" | "sv";
}): { days: OutlookDay[]; applied: string[] } {
  const result = applyAdjustments(input.series, input.adjustments, { id: input.id }, input.line, input.lang);
  const adjusted = result.days;
  // A product without a production type is built as make to stock with the default parameters (the outlook is an estimate).
  const setting = input.buildSetting ?? { type: "stock" as const };
  const p = resolveBuild(setting);
  const out: OutlookDay[] = [];
  let start = input.onHand;
  const horizon = 14; // the plan date .. the end of next week is at most 14 days
  for (let i = 0; i < Math.min(horizon, adjusted.length); i++) {
    const d = adjusted[i];
    const saldo = start - d.orders;
    const wd = weekdayOf(d.date);
    const production = wd >= 1 && wd <= 5 ? requirementFor({ date: d.date, type: setting.type ?? "stock", saldo, demand: adjusted.slice(i), buildDays: p.buildDays, fridayTarget: p.fridayTarget, triggerDays: p.triggerDays, safety: input.safety, reserve: input.reserve, batchSize: input.batchSize, capacity: input.capacity }).production : 0;
    const end = saldo + production;
    out.push({ date: d.date, demand: d.orders, source: d.source === "confirmed" ? "confirmed" : "estimated", adjustment: Math.round((d.orders - input.series[i].orders) * 100) / 100, production, endStock: end });
    start = end;
  }
  return { days: out, applied: result.applied.map((a) => a.label) };
}
