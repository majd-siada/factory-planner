import { latestPlanRun } from "@/lib/db";
import { trialLabels } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { isTrialMode } from "@/lib/mode";
import { LinesView } from "./lines-view";

export const dynamic = "force-dynamic";

export default async function LinesPage() {
  const lang = await getLang();
  const trial = isTrialMode();
  const date = trial ? undefined : latestPlanRun()?.planDate;
  return <LinesView tr={trialLabels(lang)} lang={lang} trial={trial} date={date} hasRun={trial || !!latestPlanRun()} />;
}
