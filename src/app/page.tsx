import { latestPlanRun } from "@/lib/db";
import { trialLabels } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { isTrialMode } from "@/lib/mode";
import { OverviewView } from "./overview/overview-view";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const lang = await getLang();
  const trial = isTrialMode();
  const run = trial ? null : latestPlanRun();
  const date = run?.planDate;
  return <OverviewView tr={trialLabels(lang)} lang={lang} trial={trial} date={date} hasRun={trial || !!run} sourceLabel={run?.sourceLabel} />;
}
