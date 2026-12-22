import { saveSettingsAction } from "../actions";
import { getSettings } from "@/lib/db";
import { t } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { getOrderSource } from "@/lib/order-source";
import { PageHeader } from "../components/PageHeader";
import { SubmitButton } from "../submit-button";

import { redirect } from "next/navigation";
import { isTrialMode } from "@/lib/mode";

export const dynamic = "force-dynamic";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { saved, error } = await searchParams;
  if (isTrialMode()) redirect("/"); // no saved settings in the trial
  const tr = t(await getLang());
  const s = getSettings();
  const sourceLabel = await getOrderSource().read().then((w) => w.label, (e: Error) => `${e.message}`);

  return (
    <>
      <PageHeader eyebrow={tr.shellEyebrow} title={tr.navSettings} subtitle={tr.setSubtitle} />
      {saved && <p className="alert ok" role="status">{tr.saved}</p>}
      {error === "time" && <p className="alert error" role="alert">{tr.invalidTime}</p>}
      <form action={saveSettingsAction} className="card form">
        <label>
          {tr.runTime}
          <input type="time" name="runTime" defaultValue={s.runTime} required />
        </label>
        <label className="check">
          <input type="checkbox" name="autoRun" defaultChecked={s.autoRun} /> {tr.autoRun}
        </label>
        <p className="muted">{tr.autoRunHelp}</p>
        <label>
          {tr.lookahead}
          <select name="lookaheadDays" defaultValue={s.lookaheadDays}>
            {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{tr.lookaheadOption(n)}</option>)}
          </select>
        </label>
        <p className="muted">{tr.ruleExplain(s.lookaheadDays)}</p>
        <label>
          {tr.quantityBasis}
          <select name="quantityBasis" defaultValue={s.quantityBasis}>
            {Object.entries(tr.basisOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <SubmitButton>{tr.save}</SubmitButton>
      </form>
      <section className="card">
        <h2>{tr.orderFile}</h2>
        <p><code>{sourceLabel}</code></p>
        <p className="muted">{tr.orderFileHelp}</p>
      </section>
    </>
  );
}
