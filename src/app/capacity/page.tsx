import { trialLabels } from "@/lib/i18n";
import { latestPlanRun } from "@/lib/db";
import { getLang } from "@/lib/lang";
import { isTrialMode } from "@/lib/mode";
import { CapacityEditor } from "./capacity-editor";

export const dynamic = "force-dynamic";

export default async function CapacityPage() {
  const lang = await getLang();
  // Normal mode: the summary comes from the stored plan run. The trial keeps its latest plan in the browser.
  const shifts = isTrialMode() ? undefined : latestPlanRun()?.result?.shifts;
  return <CapacityEditor tr={trialLabels(lang)} serverShifts={shifts} />;
}
