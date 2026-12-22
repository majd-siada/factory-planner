import { latestPlanRun } from "@/lib/db";
import { trialLabels } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { isTrialMode } from "@/lib/mode";
import { CapacityEditor } from "./capacity-editor";

export const dynamic = "force-dynamic";

export default async function CapacityPage() {
  const lang = await getLang();
  const trial = isTrialMode();
  // Normal mode: the plan for the latest run's date, made with this browser's settings (POST /api/plan).
  return <CapacityEditor tr={trialLabels(lang)} lang={lang} trial={trial} date={trial ? undefined : latestPlanRun()?.planDate} hasRun={trial || !!latestPlanRun()} />;
}
