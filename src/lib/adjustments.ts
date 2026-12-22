// Manual forecast adjustments (pure). The ONE place that changes the forecast: the inventory view and the plan view both
// feed their demand days through applyAdjustments before forecastDemand, so they always agree.
import type { DemandDay } from "./inventory";
import type { Adjustment, AppliedAdjustment, LineId } from "./settings-types";

const fmt = (n: number) => String(Math.round(n * 100) / 100);

/** "+20% promotion" / "-50 cartons/day holiday" (sv: "kartonger/dag"). The reason is the planner's own text. */
export function adjustmentLabel(adj: Adjustment, lang: "en" | "sv" = "en"): string {
  const sign = adj.value >= 0 ? "+" : "-";
  const amount = fmt(Math.abs(adj.value));
  const what = adj.mode === "percent" ? `${sign}${amount}%` : `${sign}${amount} ${lang === "sv" ? "kartonger/dag" : "cartons/day"}`;
  return adj.reason.trim() ? `${what} ${adj.reason.trim()}` : what;
}

const matches = (adj: Adjustment, productId: string, line: LineId | null): boolean =>
  adj.scope.type === "product" ? adj.scope.id === productId : line !== null && adj.scope.line === line;

/**
 * Apply the adjustments that match this product (by article number, or by its line) to the forecast days.
 * percent: orders x (1 + value/100); absolute: orders + value cartons per day. Within the adjustment's date range
 * (inclusive); adjustments apply in list order; a day never goes below 0. The input is not changed.
 */
export function applyAdjustments(
  forecastDays: DemandDay[],
  adjustments: Adjustment[],
  product: { id: string },
  line: LineId | null,
  lang: "en" | "sv" = "en",
): { days: DemandDay[]; applied: AppliedAdjustment[] } {
  let days = forecastDays.map((d) => ({ ...d }));
  const applied: AppliedAdjustment[] = [];
  for (const adj of adjustments) {
    if (!matches(adj, product.id, line)) continue;
    let delta = 0;
    days = days.map((d) => {
      if (d.date < adj.from || d.date > adj.to) return d;
      const next = Math.max(0, Math.round((adj.mode === "percent" ? d.orders * (1 + adj.value / 100) : d.orders + adj.value) * 100) / 100);
      if (next === d.orders) return d;
      delta += next - d.orders;
      return { ...d, orders: next, adjusted: true };
    });
    if (delta !== 0) applied.push({ adjustmentId: adj.id, delta: Math.round(delta * 100) / 100, label: adjustmentLabel(adj, lang) });
  }
  return { days, applied };
}
