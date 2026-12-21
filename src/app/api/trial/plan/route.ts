// Trial mode only: POST an Excel file, get the plan back as JSON or PDF.
import { isoWeek } from "@/lib/dates";
import { formatPlanDate, isLang, t } from "@/lib/i18n";
import { isTrialMode } from "@/lib/mode";
import { planPdf } from "@/lib/pdf";
import { explainSuggestion } from "@/lib/planning";
import { planFromUpload, UploadError } from "@/lib/trial";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isTrialMode()) return new Response("Not found", { status: 404 });

  const form = await request.formData().catch(() => null);
  if (!form) return Response.json({ error: "no_file" }, { status: 400 });
  const langParam = form.get("lang");
  const lang = isLang(langParam) ? langParam : "sv";
  const file = form.get("file");

  let run;
  try {
    run = await planFromUpload(file instanceof File ? file : null, String(form.get("weekday") ?? ""), String(form.get("lookahead") ?? ""), new Date(), String(form.get("date") ?? ""), String(form.get("register") ?? ""), String(form.get("basis") ?? ""));
  } catch (err) {
    if (err instanceof UploadError) return Response.json({ error: err.message }, { status: 400 });
    console.error("[trial] plan failed", err);
    return Response.json({ error: "unreadable" }, { status: 500 });
  }

  if (form.get("format") === "pdf") {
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
  const result = run.result!;
  return Response.json({
    title: `${tr.planFor} ${formatPlanDate(run.planDate, lang)}`,
    week: isoWeek(run.planDate),
    lines: result.lines.map((l) => ({ ...l, items: l.items.map((i) => ({ ...i, explanation: explainSuggestion(i, result.lookaheadDays, lang) })) })),
    totalCartons: result.totalCartons,
    problems: result.problems.map((p) => tr.problem(p)),
    ruleText: tr.ruleExplain(result.lookaheadDays),
    products: result.products,
  });
}
