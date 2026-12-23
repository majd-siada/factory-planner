import { trialLabels } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { isTrialMode } from "@/lib/mode";
import { OutlookView } from "./outlook-view";

export const dynamic = "force-dynamic";

export default async function OutlookPage() {
  const lang = await getLang();
  return <OutlookView tr={trialLabels(lang)} lang={lang} trial={isTrialMode()} />;
}
