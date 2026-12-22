"use client";
// The Product Register's "Learned from history" view: per product the suggested line, pallet size, reserve, safety and max level
// with source, evidence and one-click Accept; filters for new / inactive / unreliable. Inactive products are greyed, never deleted.
import { useMemo, useState } from "react";
import type { Lang, TrialLabels } from "@/lib/i18n";
import type { LearnedProduct } from "@/lib/learn-types";
import { Chip } from "../components/Chip";
import { DataTable } from "../components/DataTable";
import { InfoNote } from "../components/InfoNote";
import { SegmentedSwitch } from "../components/SegmentedSwitch";
import { acceptValue } from "../learn-session";
import { useSettings } from "../settings-store";
import { LearnedValue, fill } from "./learned-parts";
import { LearnSettingsCard } from "./learn-settings";

type Filter = "all" | "new" | "inactive" | "unreliable";
// Unreliable = the line or the pallet size (what the plan depends on) is not reliable; the other values show their own reason per cell.
const unreliable = (p: LearnedProduct) => p.active && [p.line, p.palletSize].some((l) => !l.reliable);

export function LearnedRegister({ tr, lang }: { tr: TrialLabels; lang: Lang }) {
  const [settings] = useSettings();
  const learned = settings.learned;
  const [filter, setFilter] = useState<Filter>("all");
  const products = useMemo(() => learned?.products ?? [], [learned]);
  const shown = useMemo(() => products.filter((p) => filter === "all" || (filter === "new" ? p.isNew : filter === "inactive" ? !p.active : unreliable(p))), [products, filter]);
  const day = (n: number) => (tr.weekdays as Record<number, string>)[n]?.slice(0, 3) ?? String(n);
  const f = tr.lhCols;

  return (
    <section className="card learned-section" aria-labelledby="lh-title">
      <h2 id="lh-title">{tr.lhTitle}</h2>
      <p className="muted small">{tr.lhIntro}</p>
      {!learned ? <p>{tr.lhEmpty}</p> : (
        <>
          <p className="small" data-testid="lh-summary">{fill(tr.lhSummary, { products: products.length, weeks: learned.weeksRead, first: learned.firstWeek, last: learned.lastWeek, at: new Date(learned.learnedAt).toLocaleDateString(lang) })}</p>
          <div className="lh-toolbar">
            <SegmentedSwitch name="lh-filter" label={tr.lhFilter} value={filter} onChange={(v) => setFilter(v as Filter)}
              options={[{ id: "all", label: tr.lhAll }, { id: "new", label: tr.lhNew }, { id: "inactive", label: tr.lhInactive }, { id: "unreliable", label: tr.lhUnreliable }]} />
            <span className="muted small" role="status" aria-live="polite">{fill(tr.lhRowCount, { shown: shown.length, total: products.length })}</span>
          </div>
          {shown.length === 0 ? <p>{tr.lhNoMatch}</p> : (
            <DataTable caption={tr.lhTitle} suffix={tr.scrollTable} className="lh-table">
              <thead>
                <tr><th scope="col">{f.product}</th><th scope="col">{f.status}</th><th scope="col">{f.line}</th><th scope="col">{f.palletSize}</th><th scope="col">{f.reserve}</th><th scope="col">{f.safety}</th><th scope="col">{f.maxLevel}</th><th scope="col">{f.weekdays}</th></tr>
              </thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.id} className={p.active ? undefined : "lh-inactive"}>
                    <th scope="row"><span className="lh-name">{p.name}</span><span className="muted small"> {p.id}{p.spec ? ` · ${p.spec}` : ""}</span></th>
                    <td>
                      <span className="lh-chips">
                        {p.isNew && <Chip tone="orange" dot>{tr.lhNewChip}</Chip>}
                        {!p.active && <Chip tone="neutral">{tr.lhInactiveChip}</Chip>}
                        {p.active && !p.isNew && <Chip tone="green">{tr.lhActiveChip}</Chip>}
                      </span>
                      <span className="muted small">{p.firstSeenWeek} – {p.lastSeenWeek}</span>
                    </td>
                    <td><LearnedValue l={p.line} tr={tr} name={p.name} fieldLabel={f.line} onAccept={() => acceptValue({ kind: "product", id: p.id, field: "line" })} /></td>
                    <td><LearnedValue l={p.palletSize} tr={tr} name={p.name} fieldLabel={f.palletSize} onAccept={() => acceptValue({ kind: "product", id: p.id, field: "palletSize" })} /></td>
                    <td><LearnedValue l={p.reserve} tr={tr} name={p.name} fieldLabel={f.reserve} onAccept={() => acceptValue({ kind: "product", id: p.id, field: "reserve" })} /></td>
                    <td><LearnedValue l={p.safety} tr={tr} name={p.name} fieldLabel={f.safety} onAccept={() => acceptValue({ kind: "product", id: p.id, field: "safety" })} /></td>
                    <td><LearnedValue l={p.maxLevel} tr={tr} name={p.name} fieldLabel={f.maxLevel} onAccept={() => acceptValue({ kind: "product", id: p.id, field: "maxLevel" })} /></td>
                    <td className="small">{p.productionWeekdays.length ? p.productionWeekdays.map(day).join(", ") : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
          <InfoNote>{tr.lhNewNote}</InfoNote>
          <InfoNote>{tr.lhInactiveNote}</InfoNote>
        </>
      )}
      <LearnSettingsCard tr={tr} />
    </section>
  );
}
