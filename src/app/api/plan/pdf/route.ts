import { latestPlanRun } from "@/lib/db";
import { isLang } from "@/lib/i18n";
import { planPdf } from "@/lib/pdf";
import { isTrialMode } from "@/lib/mode";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  const run = latestPlanRun();
  if (!run || run.status !== "ok" || !run.result) {
    return new Response("No plan available", { status: 404 });
  }
  const langParam = new URL(request.url).searchParams.get("lang");
  const lang = isLang(langParam) ? langParam : "sv";
  const bytes = await planPdf(run, lang);
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="PlayPlan_${run.planDate}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
