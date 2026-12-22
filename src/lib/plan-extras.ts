// The plan with the register and the settings applied: production groups on lines 1 and 2, the upload check against
// the register, the day-picker facts, and (PPIC) shifts with capacity, fill suggestions and allergen order per line.
// Used by the daily run and the trial. All the new PlanResult fields are optional.
import { finalFor } from "./final-quantities";
import { inactiveIds } from "./learn";
import { applyFinalQuantities, itemFromOverride, overridesOn } from "./final-quantities";
import { allergenKey, explainAllergen, sequenceByAllergen } from "./allergen-sequence";
import { capacityExplanation, explainFill, fillSuggestions, shiftsFor, splitShifts } from "./capacity";
import { weekdayOf } from "./dates";
import { chooseGroups } from "./groups";
import { HINKAR_LINE } from "./lines";
import { findWeekSheet, planForDateDetailed, weekSheetNames, type Cell, type PlanInventoryData, type PlanItem, type PlanResult, type ProductRef, type QuantityBasis } from "./planning";
import type { ProductInfo, Register } from "./products";
import { compareRegister } from "./register-check";
import type { GroupOverrides, LineGroupChoice } from "./register-types";
import { DEFAULT_SETTINGS, LINE_IDS, type AllergenOrder, type AppSettings, type LineId, type LineShifts, type ShiftName } from "./settings-types";

/** Put the items in the planner's own allergen order where an override exists; items it does not name follow in the suggested order. */
function withOverride(suggested: string[], override: string[] | undefined): string[] {
  if (!override) return suggested;
  const known = [...new Set(override)].filter((id) => suggested.includes(id)); // repeated ids count once
  return [...known, ...suggested.filter((id) => !known.includes(id))];
}

const changesIn = (items: PlanItem[]) => items.slice(1).filter((x, i) => allergenKey(x.info.allergen) !== allergenKey(items[i].info.allergen)).length;

/** Shifts, capacity, fill suggestions and allergen order for every line. Items are only placed, never changed or dropped. */
export function buildShifts(lines: PlanResult["lines"], candidates: PlanItem[], groups: LineGroupChoice[], settings: AppSettings, date: string): LineShifts[] {
  return LINE_IDS.map((line: LineId) => {
    const items = lines.find((l) => l.line === line)?.items ?? [];
    const capacity = settings.capacity.lines[line];
    // Hinkar (line 5) has its OWN capacity and shifts (its own row in the capacity table); it stays outside the hummus capacity,
    // groups and needsManualAdd, and over capacity never drops its quantity.
    const isHinkar = line === HINKAR_LINE;
    const count = shiftsFor(settings, line, date);
    const split = splitShifts(items, line, count, capacity.palletsPerShift, settings.shiftMoves, { date });

    const order = (shift: ShiftName, list: PlanItem[]) => {
      const seq = sequenceByAllergen(list, (i) => i.info.allergen);
      const override = settings.allergenOrderOverrides.find((o) => o.date === date && o.line === line && o.shift === shift)?.order;
      const ids = withOverride(seq.order, override);
      const sorted = ids.map((id) => list.find((i) => i.id === id)!);
      return { sorted, changes: changesIn(sorted), before: seq.before };
    };
    const day = order("day", split.day);
    const evening = order("evening", split.evening);
    const allergenOrder: AllergenOrder = {
      day: day.sorted.map((i) => i.id),
      evening: evening.sorted.map((i) => i.id),
      changes: { day: day.changes, evening: evening.changes },
      before: { day: day.before, evening: evening.before },
      explanation: allergenText({ day: day.changes, evening: evening.changes }, { day: day.before, evening: evening.before }, count, "en"),
    };

    // Suggestions to use spare capacity: products of the chosen group (lines 1 and 2) / the line (3 and 4) that are not on the plan.
    let fill: PlanItem[] = [];
    if (!isHinkar && split.spare >= 1) {
      const chosen = groups.find((g) => g.line === line)?.chosen;
      const grouped = line === 1 || line === 2;
      const pool = candidates.filter((c) => c.info.line === line && (!grouped || (chosen !== null && chosen !== undefined && c.info.group === chosen)));
      fill = fillSuggestions(pool, split.spare, "en");
    }
    return {
      line,
      count,
      palletsPerShift: capacity.palletsPerShift,
      day: day.sorted,
      evening: evening.sorted,
      usedPallets: split.usedPallets,
      usedCartons: { day: day.sorted.reduce((s, i) => s + i.quantity, 0), evening: evening.sorted.reduce((s, i) => s + i.quantity, 0) },
      over: split.over,
      overBy: split.overBy,
      capacityPallets: split.capacityPallets,
      warning: split.warning,
      spare: split.spare,
      fillSuggestions: fill,
      allergenOrder,
      assumedPallets: items.filter((i) => i.assumed).map((i) => i.id),
      explanation: capacityExplanation(split, "en"),
    };
  });
}

function allergenText(changes: { day: number; evening: number }, before: { day: number; evening: number }, count: 1 | 2, lang: "en" | "sv"): string {
  const day = explainAllergen(changes.day, before.day, lang);
  if (count === 1) return day;
  return lang === "sv" ? `Dag: ${day} Kväll: ${explainAllergen(changes.evening, before.evening, lang)}` : `Day: ${day} Evening: ${explainAllergen(changes.evening, before.evening, lang)}`;
}

/** The texts of a plan's shifts in the UI language (the numbers are stored; the sentences are made here). Pure. */
export function localiseShifts(shifts: LineShifts[], lang: "en" | "sv"): LineShifts[] {
  return shifts.map((s) => ({
    ...s,
    explanation: capacityExplanation({ usedPallets: s.usedPallets, capacityPallets: s.capacityPallets, over: s.over, overBy: s.overBy, spare: s.spare, perShift: s.palletsPerShift }, lang),
    fillSuggestions: s.fillSuggestions.map((i) => ({ ...i, explanation: explainFill(i, lang) })),
    allergenOrder: { ...s.allergenOrder, explanation: allergenText(s.allergenOrder.changes, s.allergenOrder.before, s.count, lang) },
  }));
}

export function planWithRegister(
  sheets: { name: string; rows: Cell[][] }[],
  planDate: string,
  infoFor: (p: ProductRef) => ProductInfo,
  lookaheadDays: number,
  quantityBasis: QuantityBasis,
  register: Register,
  overrides: GroupOverrides = {},
  inventory?: PlanInventoryData,
  settings: AppSettings = DEFAULT_SETTINGS,
): PlanResult {
  // The manual forecast adjustments come from the settings: the inventory view reads the same ones.
  const data: PlanInventoryData = { ...inventory, adjustments: settings.adjustments };
  const { result: base, candidates: allCandidates } = planForDateDetailed(sheets, planDate, infoFor, lookaheadDays, quantityBasis, data);
  const found = findWeekSheet(sheets, planDate);
  const extras = { date: planDate, weekday: weekdayOf(planDate), sheet: { name: found?.name.trim() ?? weekSheetNames(planDate)[0], found: !!found } };
  if (!found) return { ...base, ...extras };

  // Products the learning marked inactive (no orders for the set number of weeks) are left out of the plan and the capacity, unless they have orders now.
  const inactive = inactiveIds(settings.learned);
  const skip = (i: PlanItem) => inactive.has(i.id) && i.orders + i.ordersAhead === 0 && finalFor(settings, planDate, i.id) === undefined;
  base.lines = base.lines.map((l) => ({ line: l.line, items: l.items.filter((i) => !skip(i)) }));
  const candidates = allCandidates.filter((c) => !inactive.has(c.id));
  const items = base.lines.flatMap((l) => l.items);
  const groups = chooseGroups(items, register, overrides, base.products.map((p) => p.id));
  const keep = new Set<PlanItem>(groups.planItems);
  const lines = base.lines.map((l) => ({ line: l.line, items: l.items.filter((i) => keep.has(i)) }));
  // A shiftMoves entry for a product that is not on the plan, only a fill suggestion, means "add this suggestion to that shift":
  // an explicit act by the planner (one whole pallet); the product then enters the plan.
  const onPlan = new Set(lines.flatMap((l) => l.items.map((i) => i.id)));
  for (const m of settings.shiftMoves) {
    if (m.date !== planDate || onPlan.has(m.productId)) continue;
    const c = candidates.find((x) => x.id === m.productId && x.info.line && (x.palletSize ?? 1) > 1);
    if (!c) continue;
    const size = c.palletSize!;
    const added: PlanItem = { ...c, quantity: size, cartons: size, rounded: size, pallets: 1, addedFromSuggestion: true, explanation: explainFill({ ...c, quantity: size }, "en") };
    lines[c.info.line! - 1].items.push(added);
    onPlan.add(c.id);
  }
  // Final plan override: the planner's own quantities replace the suggestions on the plan (the suggestion is kept in `suggested`).
  // An override > 0 for a product that is not on the plan puts it on the plan (suggested 0); 0 keeps the row visible but out of the shifts.
  for (const f of overridesOn(settings, planDate)) {
    if (onPlan.has(f.productId) || f.quantity <= 0) continue;
    const c = candidates.find((x) => x.id === f.productId && x.info.line);
    if (!c) continue;
    lines[c.info.line! - 1].items.push(itemFromOverride(c));
    onPlan.add(c.id);
  }
  for (const l of lines) l.items = applyFinalQuantities(l.items, settings, planDate);
  const shiftLines = lines.map((l) => ({ line: l.line, items: l.items.filter((i) => !(i.overridden && i.quantity === 0)) }));
  return {
    ...base,
    ...extras,
    lines,
    totalCartons: lines.reduce((sum, l) => sum + l.items.reduce((t, i) => t + i.quantity, 0), 0),
    registerCheck: compareRegister(base.products, register),
    groups: groups.perLine,
    needsManualAdd: groups.needsManualAdd,
    shifts: buildShifts(shiftLines, candidates.filter((c) => !onPlan.has(c.id)), groups.perLine, settings, planDate),
  };
}
