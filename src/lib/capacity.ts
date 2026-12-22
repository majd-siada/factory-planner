// Capacity & shifts (pure). Everything is counted in pallets of the register's cartons per pallet.
// No capacity numbers are ever invented: palletsPerShift null = "not entered" (the plan is not split and says so).
import type { PlanItem } from "./planning";
import type { AppSettings, LineId, ShiftCount, ShiftMove } from "./settings-types";

/** Shifts a line runs on a date: the date's override, else the line's default. */
export function shiftsFor(settings: AppSettings, line: LineId, date: string): ShiftCount {
  const cap = settings.capacity.lines[line];
  return cap.shiftOverrides[date] ?? cap.shifts;
}

/** Pallets of an item = cartons / cartons per pallet (a missing or 1-carton pallet size counts cartons). */
export function palletsOf(item: PlanItem): number {
  const size = item.palletSize && item.palletSize > 1 ? item.palletSize : 1;
  return (item.quantity ?? item.cartons) / size;
}

export type CapacityWarning = "over_capacity" | "capacity_not_entered" | null;
export interface ShiftSplit {
  day: PlanItem[];
  evening: PlanItem[];
  usedPallets: { day: number; evening: number };
  /** Pallets per shift x shifts; null = not entered. */
  capacityPallets: number | null;
  /** Pallets one shift can make; null = not entered. */
  perShift: number | null;
  over: boolean;
  /** Pallets that do not fit (0 when not over). */
  overBy: number;
  /** Free pallets over all shifts (0 when over or when capacity is not entered). */
  spare: number;
  warning: CapacityWarning;
}

const byArticle = (a: string, b: string) => (Number(a) - Number(b) || a.localeCompare(b));

/** Urgency order: EARLIEST shortage first (no shortage last), ties by larger requirement, then article number. */
function priority(a: PlanItem, b: PlanItem): number {
  const sa = a.shortageDate ?? "9999-12-31";
  const sb = b.shortageDate ?? "9999-12-31";
  if (sa !== sb) return sa < sb ? -1 : 1;
  const ra = a.netRequirement ?? a.quantity;
  const rb = b.netRequirement ?? b.quantity;
  if (ra !== rb) return rb - ra;
  return byArticle(a.id, b.id);
}

const r2 = (x: number) => Math.round(x * 100) / 100; // no 2.3333333333333335 in API output
const sum = (items: PlanItem[]) => items.reduce((s, i) => s + palletsOf(i), 0);

/**
 * Split one line's items over its shifts. One shift: everything in `day`. Two shifts: the day shift is filled in urgency
 * order (earliest shortage first) up to its capacity, the remainder goes to the evening; manual moves win. The group
 * (machine set-up) is the same in both shifts: items are never changed, only placed. Nothing is dropped: over capacity
 * is flagged, never cut. `opts.date` limits the manual moves to that plan date.
 */
export function splitShifts(items: PlanItem[], _line: LineId, shiftCount: ShiftCount, palletsPerShift: number | null, moves: ShiftMove[], opts: { date?: string } = {}): ShiftSplit {
  const sorted = [...items].sort(priority);
  const moved = new Map(moves.filter((m) => opts.date === undefined || m.date === opts.date).map((m) => [m.productId, m.shift]));
  let day: PlanItem[] = [];
  let evening: PlanItem[] = [];

  if (shiftCount === 1 || palletsPerShift === null) {
    day = sorted; // one shift, or capacity not entered: nothing to split on
  } else {
    const manualDay = sorted.filter((i) => moved.get(i.id) === "day");
    const manualEvening = sorted.filter((i) => moved.get(i.id) === "evening");
    const rest = sorted.filter((i) => !moved.has(i.id));
    day = [...manualDay];
    evening = [...manualEvening];
    let used = sum(day);
    let overflow = false;
    for (const i of rest) {
      const p = palletsOf(i);
      if (!overflow && (used + p <= palletsPerShift + 1e-9 || day.length === 0)) {
        day.push(i);
        used += p;
      } else {
        overflow = true; // strict priority: once one item does not fit, the later (less urgent) ones go to the evening too
        evening.push(i);
      }
    }
    day.sort(priority);
    evening.sort(priority);
  }

  const usedDay = sum(day);
  const usedEvening = sum(evening);
  const capacityPallets = palletsPerShift === null ? null : palletsPerShift * shiftCount;
  const overBy = palletsPerShift === null ? 0 : Math.max(0, usedDay - palletsPerShift) + Math.max(0, usedEvening - (shiftCount === 2 ? palletsPerShift : 0));
  const over = overBy > 1e-9;
  return {
    day,
    evening,
    usedPallets: { day: r2(usedDay), evening: r2(usedEvening) },
    capacityPallets,
    perShift: palletsPerShift,
    over,
    overBy: over ? r2(overBy) : 0,
    spare: capacityPallets === null || over ? 0 : r2(Math.max(0, capacityPallets - usedDay - usedEvening)),
    warning: palletsPerShift === null ? "capacity_not_entered" : over ? "over_capacity" : null,
  };
}

const n = (x: number) => String(Math.round(x * 10) / 10);

/** Plain-language capacity line (sv/en). */
export function capacityExplanation(r: Pick<ShiftSplit, "usedPallets" | "capacityPallets" | "over" | "overBy" | "spare"> & { perShift: number | null }, lang: "en" | "sv" = "en"): string {
  const sv = lang === "sv";
  if (r.perShift === null) return sv ? `Pallar ${n(r.usedPallets.day + r.usedPallets.evening)}; ange kapacitet (pallar per skift) för att se om det ryms.` : `Pallets ${n(r.usedPallets.day + r.usedPallets.evening)}; enter capacity (pallets per shift) to see whether it fits.`;
  const base = sv ? `Dag ${n(r.usedPallets.day)} av ${n(r.perShift)} pallar; kväll ${n(r.usedPallets.evening)} av ${n(r.capacityPallets! - r.perShift)}` : `Day ${n(r.usedPallets.day)} of ${n(r.perShift)} pallets; evening ${n(r.usedPallets.evening)} of ${n(r.capacityPallets! - r.perShift)}`;
  if (r.over) return sv ? `${base}; över kapacitet med ${n(r.overBy)} pallar.` : `${base}; over capacity by ${n(r.overBy)} pallets.`;
  return sv ? `${base}; ledigt ${n(r.spare)}.` : `${base}; spare ${n(r.spare)}.`;
}

/**
 * Suggestions to use spare capacity: products of the chosen group (never flexible ones, and only with a known pallet size)
 * that are not on the plan, closest to a shortage first, then furthest below target. One whole pallet each, as many as the
 * spare pallets allow. SUGGESTIONS only: the caller never adds them to the plan silently.
 */
export function fillSuggestions(candidates: PlanItem[], sparePallets: number, lang: "en" | "sv" = "en"): PlanItem[] {
  const sv = lang === "sv";
  const gap = (i: PlanItem) => (i.target ?? 0) - (i.position ?? 0);
  const eligible = candidates.filter((i) => !i.info?.flexible && (i.palletSize ?? 1) > 1);
  const ordered = [...eligible].sort((a, b) => {
    const sa = a.shortageDate ?? "9999-12-31";
    const sb = b.shortageDate ?? "9999-12-31";
    if (sa !== sb) return sa < sb ? -1 : 1;
    if (gap(a) !== gap(b)) return gap(b) - gap(a);
    return byArticle(a.id, b.id);
  });
  const out: PlanItem[] = [];
  for (const i of ordered.slice(0, Math.max(0, Math.floor(sparePallets)))) {
    const size = i.palletSize!;
    out.push({
      ...i,
      quantity: size,
      cartons: size,
      rounded: size,
      pallets: 1,
      explanation: explainFill({ ...i, quantity: size }, lang),
    });
  }
  return out;
}

/** The reason for a fill suggestion (one whole pallet), in the UI language. Pure: needs only the item's own numbers. */
export function explainFill(i: PlanItem, lang: "en" | "sv" = "en"): string {
  const sv = lang === "sv";
  const gap = (i.target ?? 0) - (i.position ?? 0);
  const size = i.palletSize ?? i.quantity;
  const why = i.shortageDate
    ? sv ? `brist väntas ${i.shortageDate}` : `shortage expected ${i.shortageDate}`
    : gap > 0
      ? sv ? `under målnivån (lager ${n(i.position ?? 0)}, mål ${n(i.target ?? 0)})` : `below target (stock ${n(i.position ?? 0)}, target ${n(i.target ?? 0)})`
      : sv ? `extra lager (lager ${n(i.position ?? 0)}, mål ${n(i.target ?? 0)})` : `extra stock (stock ${n(i.position ?? 0)}, target ${n(i.target ?? 0)})`;
  return sv ? `Förslag: gör 1 pall (${size} kartonger) av ${i.product}: ${why}.` : `Suggestion: make 1 pallet (${size} cartons) of ${i.product}: ${why}.`;
}
