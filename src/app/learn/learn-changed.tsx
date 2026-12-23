"use client";
// "What changed" after each load: new products, products that stopped, reactivated ones and changed learned values.
import Link from "next/link";
import type { TrialLabels } from "@/lib/i18n";
import { dismissLearnNote, useLearnNote } from "../learn-session";
import { useSettings } from "../settings-store";
import { fill } from "./learned-parts";

const SHOW = 8;

export function LearnChanged({ tr, link }: { tr: TrialLabels; link?: "register" | "capacity" }) {
  const note = useLearnNote();
  const [settings] = useSettings();
  if (!note) return null;
  const names = new Map((settings.learned?.products ?? []).map((p) => [p.id, p.name]));
  const nameOf = (id: string) => (id.startsWith("line:") ? `${tr.line} ${id.slice(5)} – ${tr.lineNames[Number(id.slice(5))] ?? ""}` : names.get(id) ?? id);
  const { newProducts, stoppedProducts, reactivated, changed } = note.summary;
  const none = !note.failed && newProducts.length + stoppedProducts.length + reactivated.length + changed.length === 0;
  const fields = tr.lhFields as Record<string, string>;
  const list = (title: string, items: string[]) => items.length === 0 ? null : (
    <div className="lh-changed-group">
      <h3>{fill(title, { n: items.length })}</h3>
      <ul className="small">
        {items.slice(0, SHOW).map((t, i) => <li key={i}>{t}</li>)}
        {items.length > SHOW && <li className="muted">{fill(tr.lhMore, { n: items.length - SHOW })}</li>}
      </ul>
    </div>
  );
  return (
    <section className="card lh-changed" aria-labelledby="lh-changed-title" data-testid="lh-changed">
      <div className="lh-changed-head">
        <h2 id="lh-changed-title">{tr.lhChangedTitle}</h2>
        <button type="button" className="button secondary small" onClick={dismissLearnNote}>{tr.lhDismiss}</button>
      </div>
      {note.failed && <p className="alert warn" role="status">{tr.lhFailed}</p>}
      {none && <p className="small">{tr.lhChangedNone}</p>}
      {list(tr.lhNewList, newProducts.map(nameOf))}
      {list(tr.lhStoppedList, stoppedProducts.map(nameOf))}
      {list(tr.lhReactivatedList, reactivated.map(nameOf))}
      {list(tr.lhChangedList, changed.map((c) => fill(tr.lhChangeLine, { name: nameOf(c.id), field: fields[c.field] ?? c.field, from: c.from ?? "–", to: c.to ?? "–" })))}
      {link && <p className="small"><Link href={link === "register" ? "/register" : "/capacity"}>{link === "register" ? tr.lhGoRegister : tr.lhGoCapacity}</Link></p>}
    </section>
  );
}
