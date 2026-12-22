// The JSON a plan request answers with (trial upload and normal-mode POST /api/plan share it). Pure.
import { isoWeek } from "./dates";
import { formatPlanDate, t, type Lang } from "./i18n";
import type { PlanRun } from "./db";
import { localiseShifts } from "./plan-extras";
import { explainPlanItem, type PlanItem } from "./planning";

export function planResponseBody(run: PlanRun, lang: Lang) {
  const tr = t(lang);
  const result = run.result!;
  const localised = (i: PlanItem) => ({ ...i, explanation: explainPlanItem(i, result.lookaheadDays, lang) });
  return {
    title: `${tr.planFor} ${formatPlanDate(run.planDate, lang)}`,
    week: isoWeek(run.planDate),
    lines: result.lines.map((l) => ({ ...l, items: l.items.map(localised) })),
    totalCartons: result.totalCartons,
    problems: result.problems.map((p) => tr.problem(p)),
    /** The same problems, typed (header_missing {sheet, column}, sheet_missing, invalid_number {row, product, column, value}, day_missing, duplicate_product, columns_dropped, unknown_product ...) for UI such as a manual column-mapping step. Warnings never block the plan. */
    problemsDetail: result.problems,
    ruleText: tr.ruleExplain(result.lookaheadDays),
    products: result.products,
    repack: (result.lines.find((l) => l.line === 4)?.items ?? []).map(localised), // line 4 as its own section (also still in `lines`)
    date: result.date,
    weekday: result.weekday,
    sheet: result.sheet,
    registerCheck: result.registerCheck,
    groups: result.groups,
    needsManualAdd: result.needsManualAdd?.map(localised),
    shifts: result.shifts ? localiseShifts(result.shifts, lang).map((s) => ({ ...s, day: s.day.map(localised), evening: s.evening.map(localised) })) : undefined,
    adjustmentsApplied: result.adjustmentsApplied,
  };
}

export function pdfResponse(bytes: Uint8Array, planDate: string): Response {
  return new Response(Buffer.from(bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="PlayPlan_${planDate}.pdf"`, "Cache-Control": "no-store" },
  });
}
