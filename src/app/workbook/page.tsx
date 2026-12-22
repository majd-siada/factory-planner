import { t, trialLabels } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { isTrialMode } from "@/lib/mode";
import { WorkbookLive } from "./workbook-live";
import { WorkbookTrial } from "./workbook-trial";

export const dynamic = "force-dynamic";

export default async function WorkbookPage() {
  const lang = await getLang();
  const labels = trialLabels(lang);
  if (isTrialMode()) return <WorkbookTrial tr={labels} lang={lang} />;
  return <WorkbookLive tr={t(lang)} lang={lang} />;
}
