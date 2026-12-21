// The plan with the register applied: production groups on lines 1 and 2, the upload check against
// the register, and the day-picker facts (date, weekday, whether the week's sheet was found).
// Used by the daily run and the trial. All the new PlanResult fields are optional.
import { weekdayOf } from "./dates";
import { chooseGroups } from "./groups";
import { findWeekSheet, planForDate, weekSheetNames, type Cell, type PlanItem, type PlanResult, type ProductRef, type QuantityBasis } from "./planning";
import type { ProductInfo, Register } from "./products";
import { compareRegister } from "./register-check";
import type { GroupOverrides } from "./register-types";

export function planWithRegister(
  sheets: { name: string; rows: Cell[][] }[],
  planDate: string,
  infoFor: (p: ProductRef) => ProductInfo,
  lookaheadDays: number,
  quantityBasis: QuantityBasis,
  register: Register,
  overrides: GroupOverrides = {},
  actualProduction?: (productId: string, date: string) => number | undefined,
): PlanResult {
  const base = planForDate(sheets, planDate, infoFor, lookaheadDays, quantityBasis, actualProduction);
  const found = findWeekSheet(sheets, planDate);
  const extras = { date: planDate, weekday: weekdayOf(planDate), sheet: { name: found?.name.trim() ?? weekSheetNames(planDate)[0], found: !!found } };
  if (!found) return { ...base, ...extras };

  const items = base.lines.flatMap((l) => l.items);
  const groups = chooseGroups(items, register, overrides, base.products.map((p) => p.id));
  const keep = new Set<PlanItem>(groups.planItems);
  const lines = base.lines.map((l) => ({ line: l.line, items: l.items.filter((i) => keep.has(i)) }));
  return {
    ...base,
    ...extras,
    lines,
    totalCartons: lines.reduce((sum, l) => sum + l.items.reduce((t, i) => t + i.quantity, 0), 0),
    registerCheck: compareRegister(base.products, register),
    groups: groups.perLine,
    needsManualAdd: groups.needsManualAdd,
  };
}
