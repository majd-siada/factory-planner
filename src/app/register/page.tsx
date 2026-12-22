import { redirect } from "next/navigation";
import { t, trialLabels } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { isTrialMode } from "@/lib/mode";
import { registerGet } from "@/lib/register-service";
import type { RegisterResponse } from "@/lib/register-types";
import { SettingsIo } from "../settings-io";
import { ServerRegister } from "./server-register";
import { TrialRegister } from "./trial-register";

export const dynamic = "force-dynamic";

export default async function RegisterPage() {
  const lang = await getLang();
  const tr = t(lang);
  const labels = trialLabels(lang);

  if (isTrialMode()) {
    // No database in the trial: the register is kept in this browser.
    return (
      <>
        <h1>{tr.regTitle}</h1>
        <p className="muted small">{tr.registerLocalNote}</p>
        <SettingsIo tr={labels} />
        <TrialRegister tr={labels} />
      </>
    );
  }
  const r = registerGet();
  if (r.status !== 200) redirect("/");
  const { rows } = r.body as RegisterResponse;
  return (
    <>
      <h1>{tr.regTitle}</h1>
      <SettingsIo tr={labels} />
      <ServerRegister rows={rows} tr={labels} />
    </>
  );
}
