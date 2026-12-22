import { trialLabels } from "@/lib/i18n";
import { latestPlanRun } from "@/lib/db";
import { getLang } from "@/lib/lang";
import { isTrialMode } from "@/lib/mode";
import { localiseShifts } from "@/lib/plan-extras";
import { CapacityEditor } from "./capacity-editor";

export const dynamic = "force-dynamic";

export default async function CapacityPage() {
  const lang = await getLang();
  // Normal mode: start from the stored plan run (in the visitor's language); the editor then asks
  // POST /api/plan for the plan with the browser's settings. The trial keeps its latest plan in the browser.
  const run = isTrialMode() ? null : latestPlanRun();
  const shifts = run?.result?.shifts ? localiseShifts(run.result.shifts, lang) : undefined;
  return <CapacityEditor tr={trialLabels(lang)} lang={lang} serverShifts={shifts} livePlanDate={run?.planDate} />;
}
