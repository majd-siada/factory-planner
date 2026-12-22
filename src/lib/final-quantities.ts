// "Final plan override": the planner's own quantity per date + product replaces the engine's suggestion on the plan.
// Pure. The suggestion is kept in `suggested` and is NEVER changed; `quantity` becomes the final number so everything that
// reads the plan (line totals, pallets, shift capacity, PDF) follows it automatically.
import type { AppSettings, FinalQuantity } from "./settings-types";
import type { PlanItem } from "./planning";

export const finalFor = (settings: Pick<AppSettings, "finalQuantities">, date: string, productId: string): number | undefined =>
  settings.finalQuantities?.find((f) => f.date === date && f.productId === productId)?.quantity;

const pallets = (q: number, size?: number) => q / (size && size > 1 ? size : 1);

/** One item with its override applied (the item itself when there is none). */
export function applyFinalQuantity(item: PlanItem, final: number | undefined): PlanItem {
  if (final === undefined) return item;
  const suggested = item.quantity;
  const next: PlanItem = { ...item, quantity: final, suggested, finalQuantity: final, overridden: true, difference: final - suggested, finalPallets: pallets(final, item.palletSize) };
  return { ...next, explanation: `${explainFinal(next, "en")} ${item.explanation ?? ""}`.trim() };
}

/** Items of one plan date with the planner's final quantities applied. Items without an override are returned unchanged. */
export function applyFinalQuantities(items: PlanItem[], settings: Pick<AppSettings, "finalQuantities">, date: string): PlanItem[] {
  if (!settings.finalQuantities?.length) return items;
  return items.map((i) => applyFinalQuantity(i, finalFor(settings, date, i.id)));
}

/** A candidate (not on the plan) that the planner gives a quantity > 0: it enters the plan with suggested 0. */
export function itemFromOverride(candidate: PlanItem): PlanItem {
  // the override itself is applied afterwards with the rest of the plan
  return { ...candidate, quantity: 0, cartons: 0, rounded: 0, pallets: 0, addedFromSuggestion: false };
}

export const overridesOn = (settings: Pick<AppSettings, "finalQuantities">, date: string): FinalQuantity[] => (settings.finalQuantities ?? []).filter((f) => f.date === date);

export function explainFinal(item: PlanItem, lang: "en" | "sv"): string {
  const d = item.difference ?? 0;
  const sign = d > 0 ? `+${d}` : `${d}`;
  return lang === "sv"
    ? `Planerarens slutliga mängd ${item.finalQuantity} (förslag ${item.suggested}, ${sign}).`
    : `Planner's final quantity ${item.finalQuantity} (suggestion ${item.suggested}, ${sign}).`;
}
