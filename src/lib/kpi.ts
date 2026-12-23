// PPIC KPIs from the order workbook alone (all week sheets, no database). The workbook's Plan cells ARE the production
// (what was produced); a shortage = orders not covered by stock + Plan (a negative Saldo); cartons not produced = that unmet
// quantity. Pure; every metric carries a plain-language explanation (sv/en).
import { buildSettingsFrom, demandFromHistory, requirementFor, resolveBuild } from "./stock-build";
import { saldoSeries, unmetOrders } from "./saldo";
import { finalFor } from "./final-quantities";
import { addDays, isoWeek, isoWeekYear, weekdayOf } from "./dates";
import { percentile, requirement } from "./inventory";
import { findWeekSheet, parseWeekSheet, suggestLine, type Cell, type ProductWeek } from "./planning";
import { own, type Register } from "./products";
import { shiftsFor } from "./capacity";
import type { AppSettings, ByKey, KpiQuery, KpiResult, LineId } from "./settings-types";

const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const mondayOf = (date: string) => addDays(date, -((weekdayOf(date) + 6) % 7));
const weekKeys = new Map<string, string>(); // a date's ISO-week key is asked for millions of times: computed once per date
const weekKey = (date: string) => {
  let k = weekKeys.get(date);
  if (k === undefined) weekKeys.set(date, (k = `${isoWeekYear(date)}-W${String(isoWeek(date)).padStart(2, "0")}`));
  return k;
};
const r1 = (n: number) => Math.round(n * 10) / 10;
const add = (m: ByKey, k: string, v: number) => void (m[k] = (m[k] ?? 0) + v);

interface Day {
  date: string;
  id: string;
  name: string;
  line: LineId | null;
  start: number;
  plan: number;
  orders: number;
  end: number;
  /** Position in the product's same-weekday list (chronological): the forecast looks back from here. */
  /** The sheet's own Saldo cell of the day (the stock at the start of the day), when the column is trusted. */
  saldoCell?: number;
  nth?: number;
  wd?: number;
}

const parsedCache = new WeakMap<Cell[][], ProductWeek[]>();
const parse = (name: string, rows: Cell[][]) => {
  let p = parsedCache.get(rows);
  if (!p) parsedCache.set(rows, (p = parseWeekSheet(name, rows).products));
  return p;
};

export function computeKpis(
  sheets: { name: string; rows: Cell[][] }[],
  register: Register,
  settings: AppSettings,
  query: KpiQuery,
  lang: "en" | "sv" = "en",
): KpiResult {
  const sv = lang === "sv";
  const { fromDate, toDate } = query;

  // ---- every product-day of every sheet from 4 weeks before the range (history for the forecast, stock carry) to a week after it (look-ahead) ----
  const days: Day[] = [];
  const byId = new Map<string, Day[]>(); // every day of a product (chronological): the max level reads it
  const sameDay = new Map<string, Day[]>(); // product + weekday (chronological): the forecast looks 4 weeks back in it
  const carried = new Map<string, number>();
  for (let m = mondayOf(addDays(fromDate, -28)); m <= addDays(mondayOf(toDate), 7); m = addDays(m, 7)) {
    const sheet = findWeekSheet(sheets, m);
    if (!sheet) continue;
    const seen = new Set<string>();
    for (const p of parse(sheet.name, sheet.rows)) {
      if (seen.has(p.id)) continue; // first row of a duplicate article number
      seen.add(p.id);
      let stock = carried.get(p.id) ?? p.startStock; // carried from the previous week; the count only opens the first week
      const line = (own(register, p.id)?.line ?? suggestLine(p.name) ?? null) as LineId | null;
      WEEK_ORDER.forEach((wd, k) => {
        const d = p.days[wd];
        if (!d) return;
        const [pt] = saldoSeries([{ orders: d.orders, plan: d.plan, cell: d.saldoCell }], stock); // the workbook's day convention, in one place
        const start = pt.start;
        stock = pt.end;
        const day: Day = { date: addDays(m, k), id: p.id, name: p.name, line, start, plan: d.plan, orders: d.orders, end: pt.end };
        days.push(day);
        (byId.get(p.id) ?? byId.set(p.id, []).get(p.id)!).push(day);
        const key = `${p.id}|${wd}`;
        const list = sameDay.get(key) ?? sameDay.set(key, []).get(key)!;
        day.nth = list.length;
        day.wd = wd;
        list.push(day);
      });
      carried.set(p.id, stock);
    }
  }
  const inRange = days.filter((d) => d.date >= fromDate && d.date <= toDate && (query.line === undefined || d.line === query.line));
  const sizeOf = (id: string) => {
    const c = own(register, id)?.cartonCount;
    return c && c > 1 ? c : 1;
  };
  const lineKey = (l: LineId | null) => (l === null ? "none" : String(l));

  // ---- shortages and cartons not produced ----
  const shortages: KpiResult["shortages"] = { count: 0, byLine: {}, byWeek: {}, rows: [], explanation: "" };
  const notProduced: KpiResult["notProducedCartons"] = { total: 0, byLine: {}, byWeek: {}, explanation: "" };
  for (const d of inRange) {
    // Unmet = how much the deficit GREW that day (capped at the day's orders): a standing backlog is not counted again each day.
    // The orders listed beside a day's Plan are covered by that Plan: a shortage is a negative END of day (the sheet's Saldo of the next day).
    const unmet = unmetOrders({ start: d.start, end: d.end, orders: d.orders });
    if (unmet <= 0) continue;
    shortages.count += 1;
    add(shortages.byLine, lineKey(d.line), 1);
    add(shortages.byWeek, weekKey(d.date), 1);
    shortages.rows.push({ date: d.date, productId: d.id, line: d.line, unmet });
    notProduced.total += unmet;
    add(notProduced.byLine, lineKey(d.line), unmet);
    add(notProduced.byWeek, weekKey(d.date), unmet);
  }
  shortages.explanation = sv
    ? `${shortages.count} produkt-dagar där ordern inte täcktes av lager + Plan (underskottet växte; ett kvarstående underskott räknas inte om).`
    : `${shortages.count} product-days where orders were not covered by stock + Plan (the deficit grew; a standing backlog is not counted again).`;
  notProduced.explanation = sv ? `${notProduced.total} kartonger som inte täcktes (de saknade kvantiteterna).` : `${notProduced.total} cartons not covered (the unmet quantities).`;

  // ---- excess: end-of-day stock above a product's max level (2 x the 75th percentile of its own positive end stocks) ----
  const maxLevel = new Map<string, number | null>();
  for (const [id, ofId] of byId) {
    const p75 = percentile(ofId.filter((d) => d.end > 0).map((d) => d.end), 0.75);
    maxLevel.set(id, p75 === null ? null : 2 * p75);
  }
  const excess: KpiResult["excessDays"] = { count: 0, byLine: {}, byWeek: {}, explanation: "" };
  for (const d of inRange) {
    const max = maxLevel.get(d.id);
    if (max == null || d.end <= max) continue;
    excess.count += 1;
    add(excess.byLine, lineKey(d.line), 1);
    add(excess.byWeek, weekKey(d.date), 1);
  }
  excess.explanation = sv ? `${excess.count} produkt-dagar med lager över maxnivån (2 x percentil 75 av produktens egna lagernivåer).` : `${excess.count} product-days with stock above the max level (2 x the 75th percentile of the product's own stock levels).`;

  // The planner's final quantity (settings.finalQuantities) counts as the planned quantity of that product-day.
  const plannedOf = (d: Day) => finalFor(settings, d.date, d.id) ?? d.plan;

  // ---- planned vs required (cartons) ----
  const pvr: KpiResult["plannedVsRequired"] = { byWeek: {}, byLine: {}, explanation: sv ? "Planerat (Plan-cellerna) mot behov (ordrar) i kartonger." : "Planned (the Plan cells) against required (orders), in cartons." };
  for (const d of inRange) {
    for (const [map, key] of [[pvr.byWeek, weekKey(d.date)], [pvr.byLine, lineKey(d.line)]] as const) {
      const e = (map[key] ??= { planned: 0, required: 0 });
      e.planned += plannedOf(d);
      e.required += d.orders;
    }
  }

  // ---- utilisation: planned pallets against the line's capacity ----
  const util: KpiResult["utilisation"] = { byLine: {}, byDate: [], explanation: sv ? "Planerade pallar mot linjens kapacitet över alla dagar i perioden (även dagar utan produktion); tomt = kapacitet ej angiven." : "Planned pallets against the line's capacity over ALL days of the period (idle days too); empty = capacity not entered." };
  const cells = new Map<string, { date: string; line: LineId; pallets: number }>();
  for (const d of inRange) {
    if (d.line === null || plannedOf(d) <= 0) continue;
    const c = cells.get(`${d.date}|${d.line}`) ?? { date: d.date, line: d.line, pallets: 0 };
    c.pallets += plannedOf(d) / sizeOf(d.id);
    cells.set(`${d.date}|${d.line}`, c);
  }
  // Idle days count: a line with entered capacity has a row for EVERY date of the range (0 pallets when it did not run).
  const lineFilter = (l: LineId) => query.line === undefined || query.line === l;
  for (let date = fromDate; date <= toDate; date = addDays(date, 1)) {
    for (const line of [1, 2, 3, 4, 5] as LineId[]) {
      if (lineFilter(line) && settings.capacity.lines[line].palletsPerShift !== null && !cells.has(`${date}|${line}`)) cells.set(`${date}|${line}`, { date, line, pallets: 0 });
    }
  }
  for (const c of [...cells.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.line - b.line))) {
    const perShift = settings.capacity.lines[c.line].palletsPerShift;
    const capacityPallets = perShift === null ? null : perShift * shiftsFor(settings, c.line, c.date); // Hinkar (5) has its own capacity too
    const pallets = r1(c.pallets);
    util.byDate.push({ date: c.date, line: c.line, pallets, capacityPallets, pct: capacityPallets === null ? null : r1((pallets / capacityPallets) * 100) });
  }
  for (const row of util.byDate) {
    const e = (util.byLine[String(row.line)] ??= { pallets: 0, capacityPallets: 0, pct: null });
    e.pallets = r1(e.pallets + row.pallets);
    e.capacityPallets = e.capacityPallets === null || row.capacityPallets === null ? null : e.capacityPallets + row.capacityPallets;
  }
  for (const e of Object.values(util.byLine)) e.pct = e.capacityPallets ? r1((e.pallets / e.capacityPallets) * 100) : null;

  // ---- forecast accuracy: the same weekday's average of the 4 weeks before vs the actual orders ----
  const acc = { err: {} as ByKey, act: {} as ByKey, errL: {} as ByKey, actL: {} as ByKey, mapeSum: 0, mapeN: 0, errAll: 0, actAll: 0 };
  for (const d of inRange) {
    // the same weekday of the 4 weeks before: walk back in this product's same-weekday list (the list is chronological, one day per week)
    const list = sameDay.get(`${d.id}|${d.wd}`)!;
    const earliest = addDays(d.date, -28);
    const same: Day[] = [];
    for (let i = (d.nth ?? 0) - 1; i >= 0 && list[i].date >= earliest; i--) if (list[i].date < d.date) same.push(list[i]);
    if (same.length === 0) continue; // no history: no forecast to judge
    const forecast = same.reduce((s, h) => s + h.orders, 0) / same.length;
    const e = Math.abs(forecast - d.orders);
    add(acc.err, weekKey(d.date), e);
    add(acc.act, weekKey(d.date), d.orders);
    add(acc.errL, lineKey(d.line), e);
    add(acc.actL, lineKey(d.line), d.orders);
    acc.errAll += e;
    acc.actAll += d.orders;
    if (d.orders > 0) {
      acc.mapeSum += e / d.orders;
      acc.mapeN += 1;
    }
  }
  const pct = (e: ByKey, a: ByKey): ByKey => Object.fromEntries(Object.keys(a).filter((k) => a[k] > 0).map((k) => [k, r1((e[k] / a[k]) * 100)]));
  const accOf = (e: ByKey, a: ByKey): ByKey => Object.fromEntries(Object.keys(a).filter((k) => a[k] > 0).map((k) => [k, r1(Math.min(100, Math.max(0, 100 - (e[k] / a[k]) * 100)))]));
  const accuracy: KpiResult["forecastAccuracy"] = {
    byWeek: pct(acc.err, acc.act),
    byLine: pct(acc.errL, acc.actL),
    wape: acc.actAll > 0 ? r1((acc.errAll / acc.actAll) * 100) : null,
    mape: acc.mapeN > 0 ? r1((acc.mapeSum / acc.mapeN) * 100) : null,
    accuracyPctByWeek: accOf(acc.err, acc.act),
    accuracyPctByLine: accOf(acc.errL, acc.actL),
    accuracyPct: acc.actAll > 0 ? r1(Math.min(100, Math.max(0, 100 - (acc.errAll / acc.actAll) * 100))) : null,
    explanation: sv ? "Prognosfel i % (WAPE): medelvärdet av samma veckodag de 4 föregående veckorna mot faktiska ordrar. Lägre är bättre. Träffsäkerhet = max(0, 100 − WAPE)." : "Forecast error in % (WAPE): the same weekday's average of the 4 weeks before against the actual orders. Lower is better. Accuracy = max(0, 100 − WAPE).",
  };

  // ---- plan match: engine suggestion within ONE PALLET of the planner's Plan ----
  const orderOn = new Map(days.map((d) => [`${d.id}|${d.date}`, d.orders]));
  const buildSettings = buildSettingsFrom(register, settings.learned);
  const ordersById = new Map<string, Map<string, number>>();
  const match = { n: {} as ByKey, t: {} as ByKey, nL: {} as ByKey, tL: {} as ByKey, nAll: 0, tAll: 0 };
  for (const d of inRange) {
    const size = sizeOf(d.id);
    const forecast = d.orders + (orderOn.get(`${d.id}|${addDays(d.date, 1)}`) ?? 0); // coverage 2 days: today and tomorrow
    const setting = buildSettings[d.id];
    let suggestion: number;
    if (setting?.type) {
      // a product with a production type is judged by the stock-build rule (the same one the plan uses)
      const orders = ordersById.get(d.id) ?? ordersById.set(d.id, new Map((byId.get(d.id) ?? []).map((x) => [x.date, x.orders]))).get(d.id)!;
      const p = resolveBuild(setting);
      suggestion = requirementFor({ date: d.date, type: setting.type, saldo: d.start - d.orders, demand: demandFromHistory(orders, d.date, d.orders), buildDays: p.buildDays, fridayTarget: p.fridayTarget, triggerDays: p.triggerDays, safety: 0, reserve: own(register, d.id)?.reserve ?? 0, batchSize: size, capacity: null }).production;
    } else suggestion = requirement({ onHand: d.start, forecast, batchSize: size }).production;
    if (suggestion === 0 && d.plan === 0) continue;
    const ok = Math.abs(suggestion - d.plan) <= size ? 1 : 0;
    add(match.n, weekKey(d.date), ok);
    add(match.t, weekKey(d.date), 1);
    add(match.nL, lineKey(d.line), ok);
    add(match.tL, lineKey(d.line), 1);
    match.nAll += ok;
    match.tAll += 1;
  }
  const planMatch: KpiResult["planMatchPct"] = {
    byWeek: pct(match.n, match.t),
    byLine: pct(match.nL, match.tL),
    overall: match.tAll > 0 ? r1((match.nAll / match.tAll) * 100) : null,
    explanation: sv ? "Andel av motorns förslag (lager, order idag + i morgon, hela pallar) som ligger inom EN pall från planerarens Plan." : "Share of the engine's suggestions (stock, orders today + tomorrow, whole pallets) that are within ONE pallet of the planner's Plan.",
  };

  return { query, shortages, excessDays: excess, notProducedCartons: notProduced, plannedVsRequired: pvr, utilisation: util, forecastAccuracy: accuracy, planMatchPct: planMatch };
}
