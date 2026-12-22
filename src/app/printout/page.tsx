import { latestPlanRun } from "@/lib/db";
import { trialLabels } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { isTrialMode } from "@/lib/mode";
import { PrintoutView } from "./printout-view";

export const dynamic = "force-dynamic";

export default async function PrintoutPage() {
  const lang = await getLang();
  const trial = isTrialMode();
  return <PrintoutView tr={trialLabels(lang)} lang={lang} trial={trial} date={trial ? undefined : latestPlanRun()?.planDate} hasRun={trial || !!latestPlanRun()} />;
}
