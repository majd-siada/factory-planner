// Trial mode only: POST an Excel file, get the plan back as JSON or PDF.
import { isoWeek } from "@/lib/dates";
import { formatPlanDate, isLang, t } from "@/lib/i18n";
import { isTrialMode } from "@/lib/mode";
import { planPdf } from "@/lib/pdf";
import type { GroupOverrides } from "@/lib/register-types";
import { explainPlanItem, type PlanItem } from "@/lib/planning";
import { localiseShifts } from "@/lib/plan-extras";
import { planFromUpload, RegisterInvalidError, SettingsInvalidError, UploadError } from "@/lib/trial";

export const dynamic = "force-dynamic";

/** groupOverride1 / groupOverride2: the group the planner picked for line 1 / 2 (empty = automatic). */
function groupOverridesFrom(form: FormData): GroupOverrides {
  const pick = (key: string) => {
    const v = form.get(key);
    return typeof v === "string" && v.trim() !== "" && v.length <= 60 ? v.trim() : undefined;
  };
  return { ...(pick("groupOverride1") ? { 1: pick("groupOverride1") } : {}), ...(pick("groupOverride2") ? { 2: pick("groupOverride2") } : {}) };
}

export async function POST(request: Request) {
  if (!isTrialMode()) return new Response("Not found", { status: 404 });

  const form = await request.formData().catch(() => null);
  if (!form) return Response.json({ error: "no_file" }, { status: 400 });
  const langParam = form.get("lang");
  const lang = isLang(langParam) ? langParam : "sv";
  const file = form.get("file");

  let run;
  try {
    run = await planFromUpload(file instanceof File ? file : null, String(form.get("date") ?? ""), String(form.get("lookahead") ?? ""), new Date(), String(form.get("register") ?? ""), String(form.get("basis") ?? ""), groupOverridesFrom(form), typeof form.get("settings") === "string" ? String(form.get("settings")) : null);
  } catch (err) {
    if (err instanceof SettingsInvalidError) return Response.json({ errors: err.errors }, { status: 422 });
    if (err instanceof RegisterInvalidError) return Response.json({ errors: err.errors }, { status: 422 });
    if (err instanceof UploadError) return Response.json({ error: err.message }, { status: 400 });
    console.error("[trial] plan failed", err);
    return Response.json({ error: "unreadable" }, { status: 500 });
  }

  if (form.get("format") === "pdf" || new URL(request.url).searchParams.get("format") === "pdf") {
    const bytes = await planPdf(run, lang);
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="PlayPlan_${run.planDate}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const tr = t(lang);
  const localised = (i: PlanItem) => ({ ...i, explanation: explainPlanItem(i, run.result!.lookaheadDays, lang) });
  const result = run.result!;
  return Response.json({
    title: `${tr.planFor} ${formatPlanDate(run.planDate, lang)}`,
    week: isoWeek(run.planDate),
    lines: result.lines.map((l) => ({ ...l, items: l.items.map(localised) })),
    totalCartons: result.totalCartons,
    problems: result.problems.map((p) => tr.problem(p)),
    ruleText: tr.ruleExplain(result.lookaheadDays),
    products: result.products,
    repack: (result.lines.find((l) => l.line === 4)?.items ?? []).map(localised), // line 4 as its own section (also still in `lines`)
    date: result.date,
    weekday: result.weekday,
    sheet: result.sheet,
    registerCheck: result.registerCheck,
    groups: result.groups,
    needsManualAdd: result.needsManualAdd?.map(localised),
    shifts: result.shifts ? localiseShifts(result.shifts, lang).map((s) => ({ ...s, day: s.day.map(localised), evening: s.evening.map(localised), fillSuggestions: s.fillSuggestions })) : undefined,
    adjustmentsApplied: result.adjustmentsApplied,
  });
}
