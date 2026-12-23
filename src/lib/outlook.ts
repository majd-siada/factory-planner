// "Next week outlook" (pure, browser-safe): per line and product the expected demand of next week (confirmed orders + the 4-week same-weekday average
// + manual adjustments) and the stock the plan would build, with the expected end-of-day stock per day. The weekly total is the figure to trust.
import { sanitizeColumnMap } from "./column-map";
import { addDays, factoryNow, isoWeek, isValidDate, weekdayOf } from "./dates";
import { learnedInputs } from "./learn";
import { cartonCountsOf, computeInventory, paramsFromRegister } from "./inventory-model";
import { attempt, cleanRegister, cleanSettings, RequestError, SettingsInvalidError, type EngineResult, type Sheet } from "./plan-engine";
import { LINE_IDS, type LineId } from "./settings-types";
import { resolveInfo } from "./products";
import { buildSettingsFrom } from "./stock-build";
import type { OutlookResponse } from "./stock-build-types";

export interface OutlookInput {
  sheets: Sheet[];
  settings?: unknown;
  register?: unknown;
  /** The plan date (the day being planned; default today): next week is the week after the one that holds it. */
  date?: string;
  lang?: "en" | "sv";
  columnMap?: unknown;
}

const NOTE = {
  sv: "Veckototalen är den siffra att lita på; fördelningen per dag är mindre exakt.",
  en: "The weekly total is the figure to trust; the daily split is less accurate.",
};

export function buildOutlook(input: OutlookInput): OutlookResponse {
  const lang = input.lang ?? "sv";
  if (input.date !== undefined && !isValidDate(input.date)) throw new RequestError("invalid_date");
  const today = input.date ?? factoryNow().date;
  const register = cleanRegister(input.register);
  const settings = cleanSettings(input.settings);
  const columns = sanitizeColumnMap(input.columnMap ?? undefined);
  if (columns.errors.length > 0) throw new SettingsInvalidError(columns.errors);
  const thisMonday = addDays(today, -((weekdayOf(today) + 6) % 7));
  const monday = addDays(thisMonday, 7);
  const week = { isoWeek: isoWeek(monday), monday };
  const { learnedParams, lineOf } = learnedInputs(settings.learned, register);
  const learnedById = new Map((settings.learned?.products ?? []).map((p) => [p.id, p]));
  const lineFor = (id: string, name: string): LineId | null => (resolveInfo(register, id, name).line ?? null) as LineId | null;
  const inv = computeInventory({
    sheets: input.sheets,
    date: today,
    movements: [],
    params: paramsFromRegister(register),
    defaultCoverageDays: 1,
    horizonDays: 1,
    lang,
    adjustments: settings.adjustments,
    lineFor: (id, name) => lineOf(id) ?? lineFor(id, name),
    cartonCounts: cartonCountsOf(register),
    learnedParams,
    buildSettings: buildSettingsFrom(register, settings.learned),
    columnMap: columns.map,
    outlook: true,
  });
  const lines = new Map<LineId, OutlookResponse["lines"][number]>(LINE_IDS.map((l) => [l, { line: l, weekTotalDemand: 0, weekTotalBuild: 0, products: [] }]));
  const applied = new Set<string>();
  for (const item of inv.items) {
    const line = item.line as LineId | null;
    if (!line || !lines.has(line) || !item.outlook) continue;
    const days = item.outlook.days.filter((d) => d.date >= monday && d.date <= addDays(monday, 6));
    const weekDemand = Math.ceil(days.reduce((s, d) => s + d.demand, 0));
    const build = days.reduce((s, d) => s + d.production, 0);
    if (weekDemand === 0 && build === 0 && learnedById.get(item.id)?.active === false) continue; // an inactive product with nothing expected
    const sum = (src: "confirmed" | "estimated") => Math.ceil(days.filter((d) => d.source === src).reduce((s, d) => s + d.demand, 0));
    const adjustment = Math.round(days.reduce((s, d) => s + d.adjustment, 0));
    for (const label of item.outlook.applied) applied.add(label);
    const type = item.build?.type ?? "stock";
    const entry = lines.get(line)!;
    entry.weekTotalDemand += weekDemand;
    entry.weekTotalBuild += build;
    entry.products.push({
      id: item.id,
      name: item.name,
      productionType: type,
      weekDemand,
      confirmed: sum("confirmed"),
      estimated: sum("estimated"),
      adjustment,
      build,
      days: days.map((d) => ({ date: d.date, demand: Math.ceil(d.demand), production: d.production, endStock: Math.round(d.endStock) })),
    });
  }
  for (const l of lines.values()) l.products.sort((a, b) => b.weekDemand - a.weekDemand || (a.id < b.id ? -1 : 1));
  return { week, lines: [...lines.values()].filter((l) => l.products.length > 0), note: NOTE[lang], adjustmentsApplied: [...applied] };
}

/** buildOutlook without exceptions: { ok, value } or the HTTP-style refusal (same as tryPlanResponse). */
export const tryOutlookResponse = (input: OutlookInput): EngineResult<OutlookResponse> => attempt(() => buildOutlook(input));
