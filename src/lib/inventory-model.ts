// Builds the inventory view (position, forecast, target, recommendation, projection) for every
// product from the order workbook's sheets plus recorded movements and parameters.
// No files or database here: callers pass the data in (see src/lib/inventory-service.ts).
import { addDays, weekdayOf } from "./dates";
import {
  capByCapacity, demandSeries, deriveDefaults, explain, firstExcessDate, firstShortageDate, forecastDemand, netRequirement, nextCycleDate,
  productionDate, projectEndStock, requirement, resolveParams, roundToBatch, rollOnHand, stockPosition, targetInventory, targetSeries, weekdayAverages,
  EMPTY_PARAMS, type DemandDay, type ExplainLang, type Movement, type ProductParams, type ResolvedParams,
} from "./inventory";
import { OUTLOOK_SERIES_DAYS, simulateOutlook, type OutlookDay } from "./outlook-sim";
import { BUILD_LOOKAHEAD_DAYS, explainBuild, requirementFor, resolveBuild, type BuildResult, type BuildSettings } from "./stock-build";
import { applyAdjustments } from "./adjustments";
import type { ColumnMap } from "./column-map";
import type { Adjustment, AppliedAdjustment, LineId } from "./settings-types";
import type { Register } from "./products";
import { findWeekSheet, parseWeekSheet, startStockOf, type Cell, type ProductWeek } from "./planning";

export type ItemStatus = "ok" | "reorder" | "shortage" | "excess";

/** Parameters learned from the history (assumed, confirm) by article number; accepted ones have assumed false. Precedence per parameter: explicit setting > register (cartons per pallet) > accepted > learned > data-derived default. */
export type LearnedParams = Record<string, Partial<Record<"batchSize" | "safety" | "maxLevel", { value: number; assumed: boolean }>>>;

export interface InventoryItem {
  id: string;
  name: string;
  line: number | null;
  onHand: number;
  reserved: number;
  /** Strategic reserve (params.reserve, 0 if unset): always deducted from the available stock. */
  reserve: number;
  /** onHand - reserve - reserved: can be negative. */
  available: number;
  incoming: number;
  position: number;
  /** Cartons started but not completed. No data source yet: always 0. */
  inProgress: number;
  /** The planner's Plan cells summed over the horizon. */
  plannedProduction: number;
  forecast: { total: number; confirmed: number; estimated: number; days: DemandDay[] };
  params: ResolvedParams;
  target: number;
  netRequirement: number;
  recommended: number;
  batches: number;
  /** Production was cut by the capacity (in whole pallets). */
  capped: boolean;
  status: ItemStatus;
  shortageDate: string | null;
  productionDate: string | null;
  nextCycleDate: string | null;
  excessDate: string | null;
  explanation: string;
  /** Stock building (make to stock / make to order) for this product, when it has a production type. */
  build?: BuildResult;
  /** This week's "Inv. Jeeves" count differs from the carried stock (the carried stock is used): for a warning. */
  countCheck?: { count: number; carried: number; row: number };
  /** The simulated days up to the end of next week (only when `outlook` was asked for). */
  outlook?: { days: OutlookDay[]; applied: string[] };
  /** Manual forecast adjustments that changed this product's forecast. */
  adjustmentsApplied: AppliedAdjustment[];
  explanationParts: { position: number; reserve: number; available: number; forecast: number; safety: number; target: number; net: number; recommended: number; batchSize: number };
  /** One entry per day from `date` (see InventoryResult.dates). */
  series: { stock: number[]; withPlan: number[]; target: number[] };
}

export interface InventoryTotals {
  onHand: number; reserved: number; available: number; incoming: number; safety: number; reserve: number;
  forecast: number; plannedProduction: number; inProgress: number; recommended: number;
}

export interface InventoryResult {
  date: string;
  dates: string[];
  items: InventoryItem[];
  totals: InventoryTotals;
  problems: string[];
}

export interface InventoryInput {
  sheets: { name: string; rows: Cell[][] }[];
  date: string;
  movements: Movement[];
  params: Record<string, ProductParams>;
  /** Coverage period used when a product has none set (the plan's look-ahead days + 1). */
  defaultCoverageDays: number;
  /** Days in the projection. */
  horizonDays: number;
  lineFor?: (id: string, name: string) => number | null;
  /** Past weeks used for data-derived defaults. */
  lang?: ExplainLang;
  /** Manual column mapping for sheets whose headers are not found automatically. */
  columnMap?: ColumnMap;
  /** Manual forecast adjustments (from the browser's settings). Applied to the demand days, so every view agrees. */
  adjustments?: Adjustment[];
  /** The register's cartons per pallet by article number. Production is rounded UP to whole pallets of this size. */
  cartonCounts?: Record<string, number>;
  /** Learned / accepted values from the history (see LearnedParams). */
  learnedParams?: LearnedParams;
  /** Stock building per product (make to stock / make to order, build days, Friday target). Products without an entry keep the coverage rule. */
  buildSettings?: BuildSettings;
  /** Also simulate the days from `date` to the end of NEXT week with the build rule (the "Next week outlook"). */
  outlook?: boolean;
  historyWeeks?: number;
  /** Past weeks averaged to estimate days that are not filled in yet. */
  averageWeeks?: number;
}

// The cache key is the rows AND the column map: the same rows parse differently with another manual mapping.
const parsedSheets = new WeakMap<Cell[][], Map<string, ReturnType<typeof parseWeekSheet>>>();
function parseCached(name: string, rows: Cell[][], columnMap?: ColumnMap) {
  const key = columnMap ? JSON.stringify(columnMap) : "";
  let byMap = parsedSheets.get(rows);
  if (!byMap) parsedSheets.set(rows, (byMap = new Map()));
  let r = byMap.get(key);
  if (!r) byMap.set(key, (r = parseWeekSheet(name, rows, columnMap)));
  return r;
}

const mondayOf = (date: string) => addDays(date, -((weekdayOf(date) + 6) % 7));

export function computeInventory(input: InventoryInput): InventoryResult {
  const { date, horizonDays } = input;
  const historyWeeks = input.historyWeeks ?? 26;
  const averageWeeks = input.averageWeeks ?? 4;
  const problems: string[] = [];

  const monday = mondayOf(date);
  const maxCoverage = Math.max(input.defaultCoverageDays, ...Object.values(input.params).map((p) => p.coverageDays ?? 0));
  const demandDays = Math.max(horizonDays + Math.ceil(maxCoverage), input.buildSettings ? BUILD_LOOKAHEAD_DAYS + 1 : 0, input.outlook ? OUTLOOK_SERIES_DAYS : 0);
  const futureWeeks = Math.ceil((weekdayOf(date) + demandDays) / 7) + 1;
  const dates = Array.from({ length: horizonDays }, (_, i) => addDays(date, i));

  // weeks[w] for w = -historyWeeks ... futureWeeks, each: product id -> that product's week
  const offsets = Array.from({ length: historyWeeks + futureWeeks + 1 }, (_, i) => i - historyWeeks);
  const weekMonday = (offset: number) => addDays(monday, offset * 7);
  const weeks = new Map<number, Map<string, ProductWeek>>();
  for (const offset of offsets) {
    const sheet = findWeekSheet(input.sheets, weekMonday(offset));
    if (!sheet) continue;
    const parsed = parseCached(sheet.name, sheet.rows, input.columnMap);
    if (offset === 0) problems.push(...parsed.problems.map((p) => `${sheet.name}: ${p.kind}`));
    // An article number on two rows: the FIRST row counts (the plan reports the duplicate and says so).
    const byId = new Map<string, ProductWeek>();
    for (const p of parsed.products) if (!byId.has(p.id)) byId.set(p.id, p);
    weeks.set(offset, byId);
  }
  const current = weeks.get(0);
  if (!current) {
    return { date, dates, items: [], totals: totalsOf([]), problems: [`No week sheet for ${date} (expected ${weekMonday(0)} week)`] };
  }

  // A day counts as "filled in" when any product has orders on it; otherwise the history average is used.
  const filled = new Set<string>();
  for (const offset of offsets) {
    for (const p of weeks.get(offset)?.values() ?? []) {
      for (const [wd, day] of Object.entries(p.days)) {
        if (day && day.orders > 0) filled.add(addDays(weekMonday(offset), (Number(wd) + 6) % 7));
      }
    }
  }

  const movementsBy = new Map<string, Movement[]>();
  for (const m of input.movements) (movementsBy.get(m.productId) ?? movementsBy.set(m.productId, []).get(m.productId)!).push(m);

  const items: InventoryItem[] = [];
  for (const [id, now] of current) {
    const moves = movementsBy.get(id) ?? [];
    const producedOn = (d: string) => {
      const recorded = moves.filter((m) => m.date === d && m.kind === "production");
      return recorded.length ? recorded.reduce((s, m) => s + m.quantity, 0) : undefined;
    };

    // Resolve start stocks week by week: a count wins, otherwise carry the previous week's end stock
    // (actual production where it was recorded, otherwise the planner's Plan).
    const resolved = new Map<number, ProductWeek>();
    const countChecks = new Map<string, { count: number; carried: number; row: number }>();
    let prev: { week: ProductWeek; offset: number } | undefined;
    for (const offset of offsets) {
      const w = weeks.get(offset)?.get(id);
      if (!w) {
        prev = undefined;
        continue;
      }
      let start = w.startStock;
      if (prev) {
        start = prev.week.startStock;
        for (const wd of [1, 2, 3, 4, 5, 6, 0]) {
          const d = addDays(weekMonday(prev.offset), (wd + 6) % 7);
          start += (producedOn(d) ?? prev.week.days[wd]?.plan ?? 0) - (prev.week.days[wd]?.orders ?? 0);
        }
      }
      if (prev && w.startStockCounted && Math.abs(w.startStock - start) > 0.5) countChecks.set(`${id}|${offset}`, { count: w.startStock, carried: start, row: w.row ?? 0 });
      const r = { ...w, startStock: start };
      resolved.set(offset, r);
      prev = { week: r, offset };
    }

    const ordersOn = (d: string): number | undefined => {
      const offset = Math.round((Date.parse(mondayOf(d)) - Date.parse(monday)) / (7 * 86400000));
      return resolved.get(offset)?.days[weekdayOf(d)]?.orders;
    };
    const planOn = (d: string): number => {
      const offset = Math.round((Date.parse(mondayOf(d)) - Date.parse(monday)) / (7 * 86400000));
      return resolved.get(offset)?.days[weekdayOf(d)]?.plan ?? 0;
    };

    const nowWeek = resolved.get(0)!;
    const onHand = rollOnHand({ asOf: date, baseline: { date: monday, quantity: nowWeek.startStock }, movements: moves, dailyOrders: (d) => ordersOn(d) ?? 0, plannedProduction: planOn });

    const past = offsets.filter((o) => o < 0 && resolved.has(o)).map((o) => resolved.get(o)!);
    const saved = input.params[id] ?? EMPTY_PARAMS;
    const params = resolveParams(saved, deriveDefaults(past, input.defaultCoverageDays));
    // Rule: round up to whole pallets of the register's cartons per pallet. An explicit batchSize setting wins; with no
    // cartonCount the data-derived batch size stays (flagged assumed).
    const pallet = input.cartonCounts?.[id];
    if (saved.batchSize === null && pallet !== undefined && Number.isInteger(pallet) && pallet > 0) params.batchSize = { value: pallet, assumed: false, source: "register" };
    // Learned from the history: below an explicit setting and the register, above the data-derived default (flagged assumed unless accepted).
    const learnedFor = input.learnedParams?.[id];
    if (learnedFor) {
      for (const [k, l] of Object.entries(learnedFor) as ["batchSize" | "safety" | "maxLevel", { value: number; assumed: boolean }][]) {
        const registerPallet = k === "batchSize" && params.batchSize.source === "register";
        if (saved[k] === null && !registerPallet) params[k] = { value: l.value, assumed: l.assumed, source: l.assumed ? "learned" : "setting" };
      }
    }
    const coverage = Math.max(1, params.coverageDays.value ?? input.defaultCoverageDays);
    const safety = params.safety.value ?? 0;
    const batchSize = params.batchSize.value ?? 1;
    const capacity = params.capacity.value;

    // Receipts count in the position only inside the coverage window; every receipt is also added to the projection on its own date.
    // The receipts window is at least the coverage period, even when the projection horizon is shorter (the plan uses horizon 1).
    const receiptDays = Math.max(horizonDays, Math.ceil(coverage));
    const allReceipts = Array.from({ length: receiptDays }, (_, i) => addDays(date, i)).map((d) => moves.filter((m) => m.kind === "receipt" && m.date === d).reduce((sum, m) => sum + m.quantity, 0));
    const receipts = allReceipts.slice(0, horizonDays);
    const incoming = allReceipts.slice(0, Math.ceil(coverage)).reduce((sum, n) => sum + n, 0);
    const reserve = params.reserve.value ?? 0;
    const pos = stockPosition(onHand, 0, incoming, reserve); // available = onHand - reserve - reserved; position = available + incoming

    const average = weekdayAverages(past, averageWeeks);
    const series = demandSeries(date, horizonDays + Math.ceil(coverage), (d) => (filled.has(d) ? (ordersOn(d) ?? 0) : undefined), average);
    const adjusted = applyAdjustments(series, input.adjustments ?? [], { id }, (input.lineFor?.(id, now.name) ?? null) as LineId | null, input.lang ?? "en");
    const forecast = forecastDemand(adjusted.days, coverage);
    const coverageReq = requirement({ onHand, reserve, incoming, forecast: forecast.total, safety, minLevel: params.minLevel.value, batchSize, capacity });
    // Stock building: a product with a production type (the user's or a reliable learned one) is built to its own rule instead of the coverage rule.
    // Production of day D reaches the stock from D+1, so the target looks at the order-days AFTER D and starts from the saldo after D's orders.
    const buildSetting = input.buildSettings?.[id];
    let build: BuildResult | undefined;
    if (buildSetting?.type) {
      const p = resolveBuild(buildSetting);
      const longSeries = demandSeries(date, BUILD_LOOKAHEAD_DAYS + 1, (d) => (filled.has(d) ? (ordersOn(d) ?? 0) : undefined), average);
      const longDemand = applyAdjustments(longSeries, input.adjustments ?? [], { id }, (input.lineFor?.(id, now.name) ?? null) as LineId | null, input.lang ?? "en").days;
      build = requirementFor({ date, type: buildSetting.type, saldo: onHand + incoming - longDemand[0].orders, demand: longDemand, buildDays: p.buildDays, fridayTarget: p.fridayTarget, triggerDays: p.triggerDays, safety, reserve, batchSize, capacity });
      build = { ...build, assumedFields: p.assumedFields };
    }
    const req = build ? { ...coverageReq, target: build.target, net: build.needed, rounded: build.rounded, production: build.production, pallets: build.pallets, capped: build.capped } : coverageReq;
    const { target, net, rounded, production: recommended } = req;

    const demand = adjusted.days.map((d) => d.orders);
    const horizonDemand = demand.slice(0, horizonDays);
    const base = pos.available;
    const stock = projectEndStock(base, horizonDemand, [], receipts);
    const withPlan = projectEndStock(base, horizonDemand, dates.map((d) => planOn(d)), receipts);
    const targets = targetSeries(demand, coverage, safety).slice(0, horizonDays);

    const shortageDate = firstShortageDate(dates, stock);
    const prodDate = productionDate(shortageDate, params.leadTimeDays.value ?? 0, date);
    const excessDate = firstExcessDate(dates, withPlan, params.maxLevel.value);
    const maxLevel = params.maxLevel.value;
    const status: ItemStatus = prodDate !== null && prodDate <= date ? "shortage" : net > 0 ? "reorder" : maxLevel !== null && pos.position > maxLevel ? "excess" : "ok";

    items.push({
      id,
      name: now.name,
      line: input.lineFor?.(id, now.name) ?? null,
      ...pos,
      inProgress: 0,
      plannedProduction: dates.reduce((sum, d) => sum + planOn(d), 0),
      forecast,
      params,
      target,
      netRequirement: net,
      recommended,
      batches: req.pallets,
      capped: req.capped,
      status,
      shortageDate,
      productionDate: prodDate,
      nextCycleDate: nextCycleDate(dates, pos.position, recommended, horizonDemand, targets),
      excessDate,
      ...(build ? { build } : {}),
      ...(countChecks.get(`${id}|0`) ? { countCheck: countChecks.get(`${id}|0`) } : {}),
      ...(input.outlook ? { outlook: simulateOutlook({ date, onHand: onHand + incoming, buildSetting, safety, reserve, batchSize, capacity, series: demandSeries(date, OUTLOOK_SERIES_DAYS, (d) => (filled.has(d) ? (ordersOn(d) ?? 0) : undefined), average), adjustments: input.adjustments ?? [], id, line: (input.lineFor?.(id, now.name) ?? null) as LineId | null, lang: input.lang ?? "en" }) } : {}),
      explanation: build ? explainBuild(build, input.lang ?? "en", batchSize) : explain({
        position: pos.position, onHand, reserved: 0, reserve, available: pos.available, incoming, coverageDays: coverage, forecast: forecast.total,
        forecastConfirmed: forecast.confirmed, forecastEstimated: forecast.estimated, safety, target, net, recommended, batchSize,
        capped: req.capped, adjustments: adjusted.applied.map((a) => a.label),
      }, input.lang ?? "en"),
      adjustmentsApplied: adjusted.applied,
      explanationParts: { position: pos.position, reserve, available: pos.available, forecast: forecast.total, safety, target, net, recommended, batchSize },
      series: { stock, withPlan, target: targets },
    });
  }
  return { date, dates, items, totals: totalsOf(items), problems };
}

export function totalsOf(items: InventoryItem[]): InventoryTotals {
  const sum = (f: (i: InventoryItem) => number) => items.reduce((s, i) => s + f(i), 0);
  return {
    onHand: sum((i) => i.onHand), reserved: sum((i) => i.reserved), available: sum((i) => i.available), incoming: sum((i) => i.incoming),
    safety: sum((i) => i.params.safety.value ?? 0), reserve: sum((i) => i.params.reserve.value ?? 0), forecast: sum((i) => i.forecast.total),
    plannedProduction: sum((i) => i.plannedProduction), inProgress: sum((i) => i.inProgress), recommended: sum((i) => i.recommended),
  };
}


/** The register's cartons per pallet by article number (only entries that have one). */
export function cartonCountsOf(register: Register): Record<string, number> {
  return Object.fromEntries(Object.entries(register).flatMap(([id, info]) => (info.cartonCount ? [[id, info.cartonCount]] : [])));
}

/** Product parameters carried by a register that has no database behind it (the trial): only the strategic reserve. */
export function paramsFromRegister(register: Register): Record<string, ProductParams> {
  return Object.fromEntries(Object.entries(register).flatMap(([id, info]) => (info.reserve ? [[id, { ...EMPTY_PARAMS, reserve: info.reserve }]] : [])));
}
