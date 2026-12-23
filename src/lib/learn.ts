// "Learn from history": pure, browser-safe functions (contract: docs/learn-from-history-contracts.md). No node:*, fs or database imports.
// learnFromSheets reads up to ~104 week sheets and returns SUGGESTIONS (source "learned"); values the register already holds count as the user's.
// mergeLearned keeps user / accepted values; acceptLearned turns a suggestion into a user value.
import { isoWeek, isoWeekYear, mondayOfIsoWeek } from "./dates";
import type { LearnedParams } from "./inventory-model";
import type { RegisterRow } from "./register-types";
import { deriveStats, percentile, palletSize as palletSizeOf } from "./inventory";
import {
  DEFAULT_LEARN_SETTINGS,
  MAX_LEARN_WEEKS,
  type AcceptKey,
  type Learned,
  type LearnedLine,
  type LearnedProduct,
  type LearnedProductField,
  type LearnedStore,
  type LearnChange,
  type LearnEvidence,
  type LearnResult,
  type LearnSettings,
  type LearnSummary,
  type UserValues,
} from "./learn-types";
import { buildStatsOf, medianOfNumbers, roundHalf, type BuildStats } from "./learn-build";
import { type BacktestReport, type LearnedProductionType } from "./stock-build-types";
import { isWeekSheet, parseWeekSheet, suggestLine, type Cell, type DayFigures, type Problem, type ProductWeek } from "./planning";
import { kgFromSpec, own, resolveInfo, specFromName, type Register } from "./products";
import { LINE_IDS, type AppSettings, type LineId } from "./settings-types";

/** How many week sheets are read (the most recent ones). */
export const LEARN_WINDOW_WEEKS = 104;
/** A weekday counts as a production weekday when at least this share of the product's production weeks has production on it. */
const WEEKDAY_SHARE = 0.4;
/** Days with more than this multiple of a normal (lower-half median) day look like two-shift days. */
const TWO_SHIFT_FACTOR = 1.6;
/** Observations needed before the capacity suggestions count as reliable. */
const MIN_LINE_DAYS = 20;
const MIN_SAFETY_RATIOS = 8; // the existing safety rule's own minimum
const MIN_STOCK_DAYS = 16;
/** A pallet size below this is not a pallet (a gcd of 2 or 6 is chance, not a pattern). */
const MIN_PALLET_SIZE = 12;
/** Share of a line's produced cartons whose pallet size is known before cartons are converted to pallets. */
const MIN_KNOWN_SIZE_SHARE = 0.8;

/** A suggested pallet size must look like a pallet: at least 12 cartons AND a real pattern (the most common quantity covers 30 % of the events, or the quantities repeat: at most half of the events are distinct). */
export function plausiblePallet(size: number, made: number[]): boolean {
  if (size < MIN_PALLET_SIZE || made.length === 0) return false;
  const counts = new Map<number, number>();
  for (const q of made) counts.set(q, (counts.get(q) ?? 0) + 1);
  return Math.max(...counts.values()) / made.length >= 0.3 || counts.size <= made.length / 2;
}

const medianOf = (v: number[]): number | undefined => percentile(v, 0.5) ?? undefined;
const round1 = (n: number) => Math.round(n * 10) / 10;
export const weekKeyOf = (monday: string) => `${isoWeekYear(monday)}-W${String(isoWeek(monday)).padStart(2, "0")}`;

type Sheet = { name: string; rows: Cell[][] };

/** The Monday a week sheet name stands for ("653" = 2026 week 53, "701" = 2027 week 1, "2601" = 2026 week 1); the digit-only form picks the year (ending in that digit) closest to `now`. */
export function mondayOfSheetName(name: string, now: Date): string | null {
  const n = name.trim();
  if (/^\d{4}$/.test(n)) return mondayOfIsoWeek(2000 + Number(n.slice(0, 2)), Number(n.slice(2)));
  if (!/^\d{3}$/.test(n)) return null;
  const digit = Number(n[0]);
  const week = Number(n.slice(1));
  const nowYear = now.getUTCFullYear();
  let best: { monday: string; distance: number } | null = null;
  for (let year = nowYear - 9; year <= nowYear + 1; year++) {
    if (year % 10 !== digit) continue;
    const monday = mondayOfIsoWeek(year, week);
    if (monday === null) continue;
    const distance = Math.abs(Date.parse(`${monday}T00:00:00Z`) - now.getTime());
    if (best === null || distance < best.distance) best = { monday, distance };
  }
  return best?.monday ?? null;
}

/** The real week sheets of a workbook, oldest first, at most `limit` (the latest). Helper and template sheets are ignored silently. */
export function weekSheetsOf(sheets: Sheet[], now: Date, limit = LEARN_WINDOW_WEEKS): { sheet: Sheet; monday: string }[] {
  const byMonday = new Map<string, Sheet>();
  for (const sheet of sheets) {
    if (!isWeekSheet(sheet)) continue;
    const monday = mondayOfSheetName(sheet.name, now);
    if (monday !== null && !byMonday.has(monday)) byMonday.set(monday, sheet);
  }
  return [...byMonday.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-Math.min(limit, MAX_LEARN_WEEKS)).map(([monday, sheet]) => ({ sheet, monday }));
}

const learnedNumber = (value: number | null, evidence: LearnEvidence | undefined, reliable: boolean, reason?: Learned<number>["reason"]): Learned<number> => ({ value, source: "learned", ...(evidence ? { evidence } : {}), reliable, ...(reason ? { reason } : {}) });
const userValue = <T,>(value: T): Learned<T> => ({ value, source: "user", reliable: true });
const spread = (values: number[], weeks: number, events = values.length): LearnEvidence => ({ weeks, min: Math.min(...values), median: medianOf(values), max: Math.max(...values), events });

interface Acc {
  id: string;
  name: string;
  weeks: ProductWeek[]; // chronological
  weekIdx: number[];
}

/**
 * Learns from the workbook. `register` values (line, cartons per pallet, reserve) count as set by the user and are never replaced by a suggestion.
 * `now` fixes the year of the one-digit sheet names. `onProgress(done, total)` is called after each sheet read (the worker shows "Learning from history ...").
 */
export function learnFromSheets(
  sheets: Sheet[],
  register: Register,
  _settings: Pick<AppSettings, "capacity"> | undefined,
  learnSettings: LearnSettings = DEFAULT_LEARN_SETTINGS,
  now: Date = new Date(),
  onProgress?: (done: number, total: number) => void,
): LearnResult {
  const weeks = weekSheetsOf(sheets, now);
  const warnings: Problem[] = [];
  const accs = new Map<string, Acc>();
  const weeklyTotals: { monday: string; orders: number }[] = [];

  weeks.forEach(({ sheet, monday }, idx) => {
    const parsed = parseWeekSheet(sheet.name, sheet.rows);
    for (const p of parsed.problems) if (warnings.length < 200) warnings.push(p);
    let total = 0;
    const seen = new Set<string>();
    for (const p of parsed.products) {
      if (seen.has(p.id)) continue; // first row of a duplicate article number
      seen.add(p.id);
      let a = accs.get(p.id);
      if (!a) accs.set(p.id, (a = { id: p.id, name: p.name, weeks: [], weekIdx: [] }));
      a.name = p.name || a.name;
      a.weeks.push(p);
      a.weekIdx.push(idx);
      for (const d of Object.values(p.days) as (DayFigures | undefined)[]) total += d?.orders ?? 0;
    }
    weeklyTotals.push({ monday, orders: total });
    onProgress?.(idx + 1, weeks.length);
  });

  const lastIdx = weeks.length - 1;
  const hasRegister = Object.keys(register).length > 0;
  const products: LearnedProduct[] = [];
  const builds: BuildStats[] = [];
  const lineOfProduct = new Map<string, LineId | null>();
  const sizeOfProduct = new Map<string, number>();

  for (const a of accs.values()) {
    const saved = own(register, a.id);
    const name = saved?.name?.trim() ? saved.name : a.name;
    let first = -1;
    let last = -1;
    let lastOrder = -1;
    let anyOrder = false;
    const production = new Map<number, number>(); // weekday -> weeks with production
    let weeksWithProduction = 0;
    a.weeks.forEach((w, k) => {
      const idx = a.weekIdx[k];
      let active = false;
      let produced = false;
      for (const [wd, d] of Object.entries(w.days) as [string, DayFigures | undefined][]) {
        if (!d) continue;
        if (d.orders > 0) (anyOrder = true), (lastOrder = idx), (active = true);
        if (d.plan > 0) {
          active = true;
          produced = true;
          production.set(Number(wd), (production.get(Number(wd)) ?? 0) + 1);
        }
      }
      if (active) {
        if (first === -1) first = idx;
        last = idx;
      }
      if (produced) weeksWithProduction += 1;
    });
    if (first === -1) first = last = a.weekIdx[0] ?? 0; // never active: the weeks it appears in
    const isActive = anyOrder && weeks.length > 0 && isoWeeksBetween(weeks[lastOrder].monday, weeks[lastIdx].monday) < learnSettings.inactiveAfterWeeks;

    const stats = deriveStats(a.weeks, 1);
    const mondays = a.weekIdx.map((i) => weeks[i].monday);
    const bstats = buildStatsOf(a.weeks, mondays);
    const w = a.weeks.length;
    // line: the register's line is the user's; otherwise the existing name rules; otherwise nothing
    const suggested = suggestLine(name);
    const line: Learned<LineId> = saved?.line !== undefined ? userValue(saved.line as LineId) : suggested !== undefined ? { value: suggested as LineId, source: "learned", reliable: true } : { value: null, source: "learned", reliable: false, reason: "no_data" };
    const events = stats.made.length;
    const found = events >= 3 ? palletSizeOf(stats.made) : 1;
    const enough = events >= learnSettings.minEventsReliable;
    const pallet: Learned<number> =
      saved?.cartonCount !== undefined
        ? userValue(saved.cartonCount)
        : found > 1 && plausiblePallet(found, stats.made)
          ? learnedNumber(found, spread(stats.made, w), enough, enough ? undefined : "too_few_events")
          : learnedNumber(null, events > 0 ? spread(stats.made, w) : undefined, false, events === 0 ? "no_data" : !enough ? "too_few_events" : "no_pattern");
    const safetyValue = stats.ratios.length >= MIN_SAFETY_RATIOS ? stats.params.safety : null;
    const safety = learnedNumber(safetyValue, { weeks: w, events: stats.ratios.length }, safetyValue !== null, safetyValue !== null ? undefined : stats.ratios.length === 0 ? "no_data" : "too_few_events");
    const maxValue = stats.params.maxLevel;
    const maxLevel = learnedNumber(maxValue, stats.positiveEnds.length > 0 ? spread(stats.positiveEnds, w) : undefined, maxValue !== null && stats.positiveEnds.length >= MIN_STOCK_DAYS, maxValue === null ? "no_data" : stats.positiveEnds.length >= MIN_STOCK_DAYS ? undefined : "too_few_events");
    // the strategic reserve is a policy decision, not something orders reveal: only a register value counts
    const reserve: Learned<number> = saved?.reserve !== undefined ? userValue(saved.reserve) : learnedNumber(null, undefined, false, "no_data");

    const spec = saved?.spec ?? specFromName(name);
    const kg = saved?.kgPerCarton ?? (spec ? kgFromSpec(spec) : undefined);
    lineOfProduct.set(a.id, line.value);
    if (pallet.value && (pallet.source === "user" || pallet.reliable)) sizeOfProduct.set(a.id, pallet.value); // only sizes that can be trusted convert cartons to pallets
    products.push({
      id: a.id,
      name,
      line,
      ...(spec ? { spec } : {}),
      ...(kg !== undefined ? { kgPerCarton: kg } : {}),
      firstSeenWeek: weekKeyOf(weeks[first].monday),
      lastSeenWeek: weekKeyOf(weeks[last].monday),
      active: isActive,
      isNew: hasRegister && saved === undefined,
      palletSize: pallet,
      reserve,
      safety,
      maxLevel,
      productionWeekdays: [...production.entries()].filter(([, n]) => weeksWithProduction > 0 && n / weeksWithProduction >= WEEKDAY_SHARE).map(([wd]) => wd).sort((x, y) => x - y),
      weeksWithProduction,
      ...buildFields(saved, bstats, a.weeks.length, learnSettings),
    });
    builds.push(bstats);
  }
  decideTypes(products, builds, learnSettings);
  products.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));

  const lines = learnLines(accs, weeks, lineOfProduct, sizeOfProduct, register, learnSettings);
  const byIso = new Map<number, number[]>();
  for (const t of weeklyTotals) (byIso.get(isoWeek(t.monday)) ?? byIso.set(isoWeek(t.monday), []).get(isoWeek(t.monday))!).push(t.orders);
  const seasonality = { byWeek: [...byIso.entries()].sort(([x], [y]) => x - y).map(([isoW, v]) => ({ isoWeek: isoW, avgCartons: Math.round(v.reduce((s, x) => s + x, 0) / v.length) })) };

  return {
    products,
    lines,
    seasonality,
    weeksRead: weeks.length,
    firstWeek: weeks.length ? weekKeyOf(weeks[0].monday) : "",
    lastWeek: weeks.length ? weekKeyOf(weeks[lastIdx].monday) : "",
    summary: { newProducts: products.filter((p) => p.isNew).map((p) => p.id), stoppedProducts: [], reactivated: [], changed: [] },
    warnings,
  };
}

/** buildDays and fridayTarget (and a provisional production type, decided across products by decideTypes). The register's values are the user's. */
function buildFields(saved: ReturnType<typeof own>, b: BuildStats, weeks: number, ls: LearnSettings): Pick<LearnedProduct, "productionType" | "buildDays" | "fridayTarget" | "triggerDays"> {
  const enough = b.runs >= ls.minEventsReliable;
  const days: Learned<number> =
    saved?.buildDays !== undefined
      ? userValue(saved.buildDays)
      : b.runs === 0
        ? learnedNumber(null, undefined, false, "no_data")
        : learnedNumber(Math.min(10, Math.max(1, roundHalf(medianOfNumbers(b.coverDays)!))), spread(b.coverDays.map((x) => Math.round(x * 10) / 10), weeks, b.runs), enough, enough ? undefined : "too_few_events");
  const fri = b.fridayShares;
  const friday: Learned<number> =
    saved?.fridayTarget !== undefined
      ? userValue(saved.fridayTarget)
      : fri.length === 0
        ? learnedNumber(null, undefined, false, "no_data")
        : learnedNumber(Math.min(1.5, Math.max(0, Math.round(medianOfNumbers(fri)! * 100) / 100)), spread(fri.map((x) => Math.round(x * 100) / 100), weeks, fri.length), fri.length >= ls.minEventsReliable, fri.length >= ls.minEventsReliable ? undefined : "too_few_events");
  const type: LearnedProductionType =
    saved?.productionType !== undefined
      ? { value: saved.productionType, source: "user", reliable: true, runs: b.runs, runsAtZeroStock: b.runsAtZeroStock, shareZero: b.runs ? b.runsAtZeroStock / b.runs : 0, basis: "share" }
      : { value: null, source: "learned", reliable: false, ...(b.runs === 0 ? { reason: "no_data" as const } : {}), runs: b.runs, runsAtZeroStock: b.runsAtZeroStock, shareZero: b.runs ? b.runsAtZeroStock / b.runs : 0, basis: "share" };
  // the produce trigger: the planner produces when the stock after the day's orders does not cover the next order-day(s): the smallest number of order-days that
  // 80 % of the runs started below
  const trig: Learned<number> =
    saved?.triggerDays !== undefined
      ? userValue(saved.triggerDays)
      : b.coverBefore.length === 0
        ? learnedNumber(null, undefined, false, "no_data")
        : learnedNumber(Math.min(5, Math.max(1, Math.ceil((percentile(b.coverBefore, 0.8) ?? 0) * 2 + 1e-9) / 2)), spread(b.coverBefore.map((x) => Math.round(x * 10) / 10), weeks, b.runs), enough, enough ? undefined : "too_few_events");
  return { productionType: type, buildDays: days, fridayTarget: friday, triggerDays: trig };
}

/** Production type per product. The planner runs a product when its saldo has fallen to about zero for MOST products (just-in-time stock products too), so zero-start
 *  alone does not mean make to order. Rules: at most 3 runs = no type; the stock AFTER a run covering 1.5 order-days or more = stock; at least 60 % of the runs starting
 *  at zero stock AND under 1.5 order-days of cover after = order; under 30 % at zero stock = stock; in between by order frequency and volume (frequent orders and an
 *  above-median volume = stock). Reliable from MIN_TYPE_RUNS (8) runs. */
export const MIN_TYPE_RUNS = 8;
function decideTypes(products: LearnedProduct[], builds: BuildStats[], ls: LearnSettings): void {
  const medianVolume = medianOfNumbers(builds.filter((b) => b.runs > 0).map((b) => b.avgOrdersPerOrderDay)) ?? 0;
  const needed = Math.max(ls.minEventsReliable, MIN_TYPE_RUNS);
  products.forEach((p, k) => {
    const t = p.productionType;
    const b = builds[k];
    if (!t || t.source === "user" || t.runs === 0) return;
    const cover = medianOfNumbers(b.coverDays) ?? 0;
    if (t.runs <= 3) {
      p.productionType = { ...t, value: null, reliable: false, reason: "too_few_events", coverAfter: Math.round(cover * 10) / 10 };
      return;
    }
    let value: "stock" | "order";
    let basis: "share" | "volume" | "cover" = "share";
    if (cover >= 1.5) (value = "stock"), (basis = "cover");
    else if (t.shareZero >= 0.6) value = "order"; // (cover under 1.5 order-days: a run that makes about what the next order needs)
    else if (t.shareZero < 0.3) value = "stock";
    else {
      basis = "volume";
      value = b.orderDayShare >= 0.6 && b.avgOrdersPerOrderDay >= medianVolume ? "stock" : "order";
    }
    const enough = t.runs >= needed;
    p.productionType = { ...t, value, basis, coverAfter: Math.round(cover * 10) / 10, reliable: enough, ...(enough ? {} : { reason: "too_few_events" as const }), evidence: { weeks: p.weeksWithProduction, events: t.runs } };
  });
}

const isoWeeksBetween = (fromMonday: string, toMonday: string) => Math.round((Date.parse(`${toMonday}T00:00:00Z`) - Date.parse(`${fromMonday}T00:00:00Z`)) / (7 * 86_400_000));

function learnLines(accs: Map<string, Acc>, weeks: { monday: string }[], lineOf: Map<string, LineId | null>, sizeOf: Map<string, number>, register: Register, ls: LearnSettings): LearnedLine[] {
  // cartons produced per line and day; pallets via each product's pallet size (the line's median size where a product has none)
  const cartons = new Map<LineId, Map<string, number>>();
  const pallets = new Map<LineId, Map<string, number>>();
  const groups = new Map<LineId, Map<string, Map<string, number>>>(); // line -> day -> group -> cartons
  const knownSizes = new Map<LineId, number[]>();
  for (const [id, size] of sizeOf) {
    const line = lineOf.get(id);
    if (line) (knownSizes.get(line) ?? knownSizes.set(line, []).get(line)!).push(size);
  }
  const fallbackSize = (line: LineId) => medianOf(knownSizes.get(line) ?? []);
  const knownCartons = new Map<LineId, number>();
  const totalCartons = new Map<LineId, number>();
  for (const a of accs.values()) {
    const line = lineOf.get(a.id);
    if (!line) continue;
    const ownSize = sizeOf.get(a.id);
    const size = ownSize ?? fallbackSize(line);
    const group = resolveInfo(register, a.id, a.name).group;
    a.weeks.forEach((w, k) => {
      for (const [wd, d] of Object.entries(w.days) as [string, DayFigures | undefined][]) {
        if (!d || d.plan <= 0) continue;
        const day = `${a.weekIdx[k]}|${wd}`;
        const c = cartons.get(line) ?? cartons.set(line, new Map()).get(line)!;
        c.set(day, (c.get(day) ?? 0) + d.plan);
        totalCartons.set(line, (totalCartons.get(line) ?? 0) + d.plan);
        if (ownSize) knownCartons.set(line, (knownCartons.get(line) ?? 0) + d.plan);
        if (size) {
          const p = pallets.get(line) ?? pallets.set(line, new Map()).get(line)!;
          p.set(day, (p.get(day) ?? 0) + d.plan / size);
        }
        if (group && (line === 1 || line === 2)) {
          const g = groups.get(line) ?? groups.set(line, new Map()).get(line)!;
          const byGroup = g.get(day) ?? g.set(day, new Map()).get(day)!;
          byGroup.set(group, (byGroup.get(group) ?? 0) + d.plan);
        }
      }
    });
  }
  const out: LearnedLine[] = [];
  for (const line of LINE_IDS) {
    const c = cartons.get(line);
    if (!c || c.size === 0) continue;
    const dayCartons = [...c.values()];
    // pallets only where most of the line's cartons belong to products with a trusted pallet size; otherwise no pallet figures (cartons stay)
    const sizeKnown = (knownCartons.get(line) ?? 0) / (totalCartons.get(line) ?? 1) >= MIN_KNOWN_SIZE_SHARE;
    const dayPallets = sizeKnown ? [...(pallets.get(line)?.values() ?? [])] : [];
    const twoShift = (v: number, base: number) => v > TWO_SHIFT_FACTOR * base;
    const lowMedian = (v: number[]) => medianOf(v.filter((x) => x <= (medianOf(v) ?? 0))) ?? 0;
    const enough = dayCartons.length >= 8;
    const baseC = lowMedian(dayCartons);
    const twoC = enough ? dayCartons.filter((v) => twoShift(v, baseC)) : [];
    const shareTwo = enough ? twoC.length / dayCartons.length : 0;
    const perShiftC = dayCartons.map((v) => (enough && twoShift(v, baseC) ? v / 2 : v));
    const basePall = lowMedian(dayPallets);
    const perShiftP = dayPallets.map((v) => (dayPallets.length >= 8 && twoShift(v, basePall) ? v / 2 : v));
    const n = dayCartons.length;
    const reliable = n >= MIN_LINE_DAYS;
    const capacityValue = perShiftP.length > 0 ? Math.max(1, Math.ceil(percentile(perShiftP, 0.9)!)) : null;
    out.push({
      line,
      typicalCartonsPerDay: Math.round(medianOf(dayCartons)!),
      maxCartonsPerDay: Math.round(Math.max(...dayCartons)),
      ...(twoC.length > 0 ? { perShift: { typical: Math.round(medianOf(perShiftC)!), max: Math.round(Math.max(...perShiftC)) } } : {}),
      ...(perShiftP.length > 0 ? { typicalPalletsPerShift: round1(medianOf(perShiftP)!), maxPalletsPerShift: round1(Math.max(...perShiftP)) } : {}),
      palletsPerShift: capacityValue === null ? learnedNumber(null, undefined, false, "no_data") : learnedNumber(capacityValue, { weeks: weeks.length, min: round1(Math.min(...perShiftP)), median: round1(medianOf(perShiftP)!), max: round1(Math.max(...perShiftP)), events: perShiftP.length }, reliable, reliable ? undefined : "too_few_events"),
      shiftsDefault: { value: shareTwo >= 0.5 ? 2 : 1, source: "learned", evidence: { weeks: weeks.length, events: n }, reliable, ...(reliable ? {} : { reason: "too_few_events" as const }) },
      shareTwoShiftDays: Math.round(shareTwo * 100) / 100,
      groupByWeekday: groupByWeekday(groups.get(line), weeks),
    });
  }
  void ls;
  return out;
}

/** For each weekday the group that most often has the largest production share, with the share of production days it won (information only). */
function groupByWeekday(days: Map<string, Map<string, number>> | undefined, weeks: { monday: string }[]): LearnedLine["groupByWeekday"] {
  if (!days) return [];
  const perWeekday = new Map<number, Map<string, number>>();
  const totals = new Map<number, number>();
  for (const [day, byGroup] of days) {
    const [idx, wd] = day.split("|").map(Number);
    void weeks[idx];
    let top = "";
    let max = -1;
    for (const [g, v] of byGroup) if (v > max) (max = v), (top = g);
    const m = perWeekday.get(wd) ?? perWeekday.set(wd, new Map()).get(wd)!;
    m.set(top, (m.get(top) ?? 0) + 1);
    totals.set(wd, (totals.get(wd) ?? 0) + 1);
  }
  const out: LearnedLine["groupByWeekday"] = [];
  for (const [wd, m] of [...perWeekday.entries()].sort(([a], [b]) => a - b)) {
    const [group, count] = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
    out.push({ weekday: wd, group, share: Math.round((count / totals.get(wd)!) * 100) / 100 });
  }
  return out;
}

// ---------- merge / accept ----------

const PRODUCT_FIELDS: LearnedProductField[] = ["line", "palletSize", "reserve", "safety", "maxLevel"];

function pick<T>(stored: Learned<T> | undefined, fresh: Learned<T>, typed: T | undefined): Learned<T> {
  if (typed !== undefined) return { value: typed, source: "user", reliable: true }; // typed since: the user's value
  if (fresh.source === "user") return fresh; // the register holds it now
  if (stored && stored.source === "user") return stored; // accepted or typed earlier: never overwritten
  return fresh;
}

/** Merges a fresh learning run into what is stored: user / accepted values are untouched, learned values are refreshed, nothing is deleted. */
export function mergeLearned(stored: LearnedStore | null | undefined, fresh: LearnResult, userValues: UserValues = {}, opts: { settings?: LearnSettings; now?: Date } = {}): { store: LearnedStore; summary: LearnSummary } {
  const summary: LearnSummary = { newProducts: [], stoppedProducts: [], reactivated: [], changed: [] };
  const prev = new Map((stored?.products ?? []).map((p) => [p.id, p]));
  const seen = new Set<string>();
  const products: LearnedProduct[] = [];
  const changeOf = (id: string, field: string, from: Learned<unknown> | undefined, to: Learned<unknown>) => {
    if (from && from.source === "learned" && to.source === "learned" && from.value !== to.value) summary.changed.push({ id, field, from: from.value as LearnChange["from"], to: to.value as LearnChange["to"] });
  };
  for (const p of fresh.products) {
    seen.add(p.id);
    const old = prev.get(p.id);
    const typed = userValues.products?.[p.id] ?? {};
    const merged: LearnedProduct = { ...p, isNew: p.isNew && (!old || old.isNew) };
    for (const f of PRODUCT_FIELDS) {
      (merged as unknown as Record<string, Learned<unknown>>)[f] = pick(old?.[f] as Learned<unknown> | undefined, p[f] as Learned<unknown>, typed[f]);
      changeOf(p.id, f, old?.[f] as Learned<unknown> | undefined, merged[f] as Learned<unknown>);
    }
    for (const f of ["buildDays", "fridayTarget", "triggerDays"] as const) {
      if (!p[f]) continue;
      merged[f] = pick(old?.[f], p[f]!, typed[f]);
      changeOf(p.id, f, old?.[f], merged[f]!);
    }
    if (p.productionType) {
      const was = old?.productionType;
      merged.productionType = p.productionType.source === "user" ? p.productionType : was && was.source === "user" ? was : p.productionType;
      changeOf(p.id, "productionType", was, merged.productionType);
    }
    if (stored && !old) summary.newProducts.push(p.id);
    if (old && old.active && !p.active) summary.stoppedProducts.push(p.id);
    if (old && !old.active && p.active) summary.reactivated.push(p.id);
    products.push(merged);
  }
  for (const [id, old] of prev) {
    if (seen.has(id)) continue; // not in the new file: kept (never deleted), and no longer active
    if (old.active) summary.stoppedProducts.push(id);
    products.push({ ...old, active: false, isNew: false });
  }
  products.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));

  const prevLines = new Map((stored?.lines ?? []).map((l) => [l.line, l]));
  const lines = fresh.lines.map((l) => {
    const old = prevLines.get(l.line);
    const typed = userValues.lines?.[l.line] ?? {};
    const merged: LearnedLine = {
      ...l,
      palletsPerShift: pick(old?.palletsPerShift, l.palletsPerShift, typed.palletsPerShift),
      shiftsDefault: pick(old?.shiftsDefault, l.shiftsDefault, typed.shiftsDefault as 1 | 2 | undefined),
    };
    changeOf(`line:${l.line}`, "palletsPerShift", old?.palletsPerShift, merged.palletsPerShift);
    changeOf(`line:${l.line}`, "shiftsDefault", old?.shiftsDefault, merged.shiftsDefault);
    return merged;
  });
  for (const [line, old] of prevLines) if (!fresh.lines.some((l) => l.line === line)) lines.push(old);
  lines.sort((a, b) => a.line - b.line);

  const store: LearnedStore = {
    version: 1,
    learnedAt: (opts.now ?? new Date()).toISOString(),
    settings: opts.settings ?? stored?.settings ?? DEFAULT_LEARN_SETTINGS,
    products,
    lines,
    seasonality: fresh.seasonality,
    ...(stored?.backtest ? { backtest: stored.backtest } : {}),
    weeksRead: fresh.weeksRead,
    firstWeek: fresh.firstWeek,
    lastWeek: fresh.lastWeek,
  };
  return { store, summary };
}

/** Turns one learned suggestion into the user's own value (it is then never overwritten by learning). Unchanged when there is no value to accept. */
export function acceptLearned(store: LearnedStore, key: AcceptKey): LearnedStore {
  const accept = <T,>(l: Learned<T>): Learned<T> => (!l || l.value === null ? l : { ...l, source: "user", reliable: true, reason: undefined });
  if (key.kind === "product") {
    return { ...store, products: store.products.map((p) => (p.id === key.id ? { ...p, [key.field]: accept(p[key.field] as Learned<unknown>) } : p)) };
  }
  return { ...store, lines: store.lines.map((l) => (l.line === key.line ? { ...l, [key.field]: accept(l[key.field] as Learned<unknown>) } : l)) };
}

/** The user types a value for a learned parameter: it becomes the user's value (never overwritten by learning). Unknown product / line: unchanged. */
export function setUserValue(store: LearnedStore, key: AcceptKey, value: number): LearnedStore {
  if (key.kind === "product" && key.field === "productionType") return store; // the production type is text: use setProductionType
  const set = <T extends number>(l: Learned<T>): Learned<T> => ({ value: value as T, source: "user", reliable: true, ...(l.evidence ? { evidence: l.evidence } : {}) });
  if (key.kind === "product") return { ...store, products: store.products.map((p) => (p.id === key.id ? { ...p, [key.field]: set(p[key.field] as Learned<number>) } : p)) };
  return { ...store, lines: store.lines.map((l) => (l.line === key.line ? { ...l, [key.field]: set(l[key.field] as Learned<number>) } : l)) };
}

/** Writes a backtest's calibration into the store as learned SUGGESTIONS (type, build days, Friday target per product) and keeps the report's numbers.
 *  Values the user typed or accepted (source "user") are never touched; products the calibration did not tune keep what learning found. */
export function applyCalibration(store: LearnedStore, report: BacktestReport, now: Date = new Date()): LearnedStore {
  const byId = new Map(report.calibrated.map((c) => [c.productId, c]));
  const { calibrated: _calibrated, topErrors: _top, byProduct: _by, ...numbers } = report; // the per-product lists are not stored
  void _calibrated;
  void _top;
  void _by;
  // the calibration is written only when the hold-out says it generalises; otherwise the learned defaults / the old coverage rule stay (the report says so)
  if (report.recommendation !== "calibrated") return { ...store, backtest: { ...numbers, ranAt: now.toISOString() } };
  return {
    ...store,
    backtest: { ...numbers, ranAt: now.toISOString() },
    products: store.products.map((p) => {
      const c = byId.get(p.id);
      if (!c) return p;
      // the calibration kept the old coverage rule for this product: no production type (an unset learned type); a typed (user) value is never touched
      if (c.coverage) return p.productionType?.source === "user" ? p : { ...p, productionType: { runs: 0, runsAtZeroStock: 0, shareZero: 0, basis: "share" as const, ...p.productionType, value: null, source: "learned" as const, reliable: false, reason: "no_pattern" as const } };
      const learned = <T,>(old: Learned<T> | undefined, value: T): Learned<T> => (old && old.source === "user" ? old : { ...(old ?? { reliable: true }), value, source: "learned", reliable: true, reason: undefined });
      const type = p.productionType;
      return {
        ...p,
        productionType: type && type.source === "user" ? type : { runs: 0, runsAtZeroStock: 0, shareZero: 0, basis: "share" as const, ...type, value: c.productionType, source: "learned" as const, reliable: true, reason: undefined },
        buildDays: learned(p.buildDays, c.buildDays),
        fridayTarget: learned(p.fridayTarget, c.fridayTarget),
        triggerDays: learned(p.triggerDays, c.triggerDays),
      };
    }),
  };
}

/** The user sets a product's production type (it then wins over the learned one and is never overwritten). */
export function setProductionType(store: LearnedStore, id: string, type: "stock" | "order"): LearnedStore {
  return { ...store, products: store.products.map((p) => (p.id === id ? { ...p, productionType: { runs: 0, runsAtZeroStock: 0, shareZero: 0, basis: "share" as const, ...p.productionType, value: type, source: "user" as const, reliable: true, reason: undefined } } : p)) };
}

/** Register rows for the learned products (id, full name, line, spec, kg per carton), so the register fills without typing.
 *  Only the line is included when it has a value (a suggestion or the user's); pallet size / reserve are NOT copied (they stay learned, flagged assumed).
 *  Inactive products are included unless `activeOnly`. */
export function learnedRegisterRows(store: LearnedStore | undefined | null, opts: { activeOnly?: boolean } = {}): RegisterRow[] {
  return (store?.products ?? [])
    .filter((p) => !opts.activeOnly || p.active)
    .map((p) => ({ id: p.id, name: p.name, ...(p.line.value !== null ? { line: p.line.value } : {}), ...(p.spec ? { spec: p.spec } : {}), ...(p.kgPerCarton !== undefined ? { kgPerCarton: p.kgPerCarton } : {}) }));
}

// ---------- explanations (sv / en) ----------

/** One sentence about where a learned value comes from. */
export function explainLearned(l: Learned<number | string>, lang: "en" | "sv"): string {
  const sv = lang === "sv";
  if (l.source === "user") return sv ? "Satt av dig." : "Set by you.";
  if (l.value === null) {
    if (l.reason === "too_few_events") return sv ? "För få observationer för ett förslag." : "Too few observations for a suggestion.";
    if (l.reason === "no_pattern") return sv ? "Produktionsmängderna visar inget pallmönster, så ingen pallstorlek föreslås." : "The production quantities show no pallet pattern, so no pallet size is suggested.";
    return sv ? "Inget kunde läras från historiken." : "Nothing could be learned from the history.";
  }
  const e = l.evidence;
  const parts: string[] = [];
  if (e?.weeks !== undefined) parts.push(sv ? `${e.weeks} veckor` : `${e.weeks} weeks`);
  if (e?.events !== undefined) parts.push(sv ? `${e.events} observationer` : `${e.events} observations`);
  if (e?.min !== undefined && e.median !== undefined && e.max !== undefined) parts.push(sv ? `min ${e.min}, median ${e.median}, max ${e.max}` : `min ${e.min}, median ${e.median}, max ${e.max}`);
  const base = sv ? `Inlärt från historiken (${parts.join("; ")}), antaget: bekräfta.` : `Learned from the history (${parts.join("; ")}), assumed: confirm.`;
  if (l.reliable) return base;
  return base + (sv ? " Osäkert: för få observationer." : " Unreliable: too few observations.");
}


// ---------- what the engine takes from the learning ----------

/** The learned / accepted values the plan uses. Precedence is in the engine: explicit setting > register > accepted > learned > data-derived default.
 *  A learned (not accepted) value is used only when it is reliable; an accepted one always. */
export function learnedInputs(store: LearnedStore | undefined | null, register: Register): { learnedParams: LearnedParams; lineOf: (id: string) => LineId | undefined } {
  const learnedParams: LearnedParams = {};
  const lines = new Map<string, LineId>();
  for (const p of store?.products ?? []) {
    const usable = (l: Learned<number>) => l.value !== null && (l.source === "user" || l.reliable);
    const entry: LearnedParams[string] = {};
    if (usable(p.palletSize)) entry.batchSize = { value: p.palletSize.value!, assumed: p.palletSize.source !== "user" };
    if (usable(p.safety)) entry.safety = { value: p.safety.value!, assumed: p.safety.source !== "user" };
    if (usable(p.maxLevel)) entry.maxLevel = { value: p.maxLevel.value!, assumed: p.maxLevel.source !== "user" };
    if (Object.keys(entry).length > 0) learnedParams[p.id] = entry;
    // an ACCEPTED line is the user's; the suggested one is the name rule the engine already applies
    if (p.line.source === "user" && p.line.value !== null && own(register, p.id)?.line === undefined) lines.set(p.id, p.line.value);
  }
  return { learnedParams, lineOf: (id) => lines.get(id) };
}

/** Article numbers the learning marked inactive (no orders for the set number of weeks). Left out of the plan and the capacity unless they have orders now. */
export function inactiveIds(store: LearnedStore | undefined | null): Set<string> {
  return new Set((store?.products ?? []).filter((p) => !p.active).map((p) => p.id));
}
