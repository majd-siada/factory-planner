// The ONE place the backtest touches the engine. It composes the real pure rules from src/lib/inventory.ts
// (forecast -> target -> net requirement -> batch rounding), fed with the orders the engine would know.
// Safety stock and lead time stay 0 here, since in the real engine they come from per-product history.
import { demandSeries, forecastDemand, netRequirement, roundToBatch, targetInventory } from "@/lib/inventory";
import type { EngineFn } from "./metrics";

export function rulesEngine(coverageDays = 2, safety = 0): EngineFn {
  return ({ date, stock, ordersByDate, batch }) => {
    const series = demandSeries(date, coverageDays, (d) => ordersByDate[d], new Array(7).fill(0));
    const target = targetInventory(forecastDemand(series, coverageDays).total, safety);
    return roundToBatch(netRequirement(target, stock), batch);
  };
}
export const referenceEngine = rulesEngine; // kept for the existing imports
export const engine: EngineFn = rulesEngine();
