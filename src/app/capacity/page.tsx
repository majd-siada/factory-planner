import { trialLabels } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { CapacityEditor } from "./capacity-editor";

export const dynamic = "force-dynamic";

export default async function CapacityPage() {
  const lang = await getLang();
  return <CapacityEditor tr={trialLabels(lang)} />;
}
