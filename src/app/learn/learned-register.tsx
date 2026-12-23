"use client";
// The Product Register's "Learned from history" view: per product the suggested line, pallet size, reserve, safety and max level
// with source, evidence and one-click Accept; filters for new / inactive / unreliable. Inactive products are greyed, never deleted.
import { useMemo, useState } from "react";
import type { Lang, TrialLabels } from "@/lib/i18n";
import type { RegisterRow } from "@/lib/register-types";
import type { LearnedProduct } from "@/lib/learn-types";
import { fmt } from "../format";
import { Chip } from "../components/Chip";
import { DataTable } from "../components/DataTable";
import { InfoNote } from "../components/InfoNote";
import { SegmentedSwitch } from "../components/SegmentedSwitch";
import { acceptValue } from "../learn-session";
import { useSettings } from "../settings-store";
import { LearnedValue, fill } from "./learned-parts";
import { learnedRegisterRows } from "@/lib/learn";
import { setRegisterValue } from "../register/trial-register";
import { LearnSettingsCard } from "./learn-settings";

type Filter = "all" | "new" | "inactive" | "unreliable";
type Field = "engine" | "line" | "palletSize" | "reserve" | "safety" | "maxLevel";
// Default = the values the plan actually uses (line, pallet size, safety, max level); reserve is only shown.
const ENGINE: Field[] = ["line", "palletSize", "safety", "maxLevel"];
const unreliableIn = (p: LearnedProduct, f: Field) => p.active && (f === "engine" ? ENGINE : [f]).some((k) => !p[k as Exclude<Field, "engine">].reliable);

/** Jump to the "Cartons per pallet" cell of this product in the register grid above, so the value can be typed. */
function focusPalletCell(id: string) {
  const el = document.querySelector<HTMLInputElement>(`#row-${CSS.escape(id)} input[data-col="cartonCount"]`);
  el?.scrollIntoView({ block: "center" });
  el?.focus();
}

export function LearnedRegister({ tr, lang }: { tr: TrialLabels; lang: Lang }) {
  const [settings] = useSettings();
  const learned = settings.learned;
  const [filter, setFilter] = useState<Filter>("all");
  const [field, setField] = useState<Field>("engine");
  const products = useMemo(() => learned?.products ?? [], [learned]);
  const shown = useMemo(() => products.filter((p) => filter === "all" || (filter === "new" ? p.isNew : filter === "inactive" ? !p.active : unreliableIn(p, field))), [products, filter, field]);
  const fieldCount = (f: Field) => products.filter((p) => unreliableIn(p, f)).length;
  const fieldOptions: { id: Field; label: string }[] = [{ id: "engine", label: tr.lhFieldsInUse }, { id: "line", label: tr.lhCols.line }, { id: "palletSize", label: tr.lhCols.palletSize }, { id: "reserve", label: tr.lhCols.reserve }, { id: "safety", label: tr.lhCols.safety }, { id: "maxLevel", label: tr.lhCols.maxLevel }];
  const day = (n: number) => (tr.weekdays as Record<number, string>)[n]?.slice(0, 3) ?? String(n);
  const f = tr.lhCols;
  const baseRows = useMemo(() => new Map(learnedRegisterRows(learned).map((r) => [r.id, r])), [learned]);

  return (
    <section className="card learned-section" aria-labelledby="lh-title">
      <h2 id="lh-title">{tr.lhTitle}</h2>
      <p className="muted small">{tr.lhIntro}</p>
      {!learned ? <p>{tr.lhEmpty}</p> : (
        <>
          <p className="small" data-testid="lh-summary">{fill(tr.lhSummary, { products: products.length, weeks: learned.weeksRead, first: learned.firstWeek, last: learned.lastWeek, at: new Date(learned.learnedAt).toLocaleDateString(lang) })}</p>
          <div className="lh-toolbar">
            <SegmentedSwitch name="lh-filter" label={tr.lhFilter} value={filter} onChange={(v) => setFilter(v as Filter)}
              options={[{ id: "all", label: tr.lhAll }, { id: "new", label: tr.lhNew }, { id: "inactive", label: tr.lhInactive }, { id: "unreliable", label: `${tr.lhUnreliable} (${fieldCount("engine")})` }]} />
            {filter === "unreliable" && (
              <label className="lh-field">{tr.lhUnreliableIn}
                <select value={field} onChange={(e) => setField(e.target.value as Field)}>
                  {fieldOptions.map((o) => <option key={o.id} value={o.id}>{`${o.label} (${fieldCount(o.id)})`}</option>)}
                </select>
              </label>
            )}
            <span className="muted small" role="status" aria-live="polite">{fill(tr.lhRowCount, { shown: shown.length, total: products.length })}</span>
          </div>
          {shown.length === 0 ? <p>{tr.lhNoMatch}</p> : (
            <DataTable caption={tr.lhTitle} suffix={tr.scrollTable} className="lh-table">
              <thead>
                <tr><th scope="col">{f.product}</th><th scope="col">{f.status}</th><th scope="col">{f.line}</th><th scope="col">{f.productionType}</th><th scope="col">{f.buildDays}</th><th scope="col">{f.fridayTarget}</th><th scope="col">{f.palletSize}</th><th scope="col">{f.reserve}</th><th scope="col">{f.safety}</th><th scope="col">{f.maxLevel}</th><th scope="col">{f.weekdays}</th></tr>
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
                    <td>{p.productionType ? <TypeCell p={p} tr={tr} base={baseRows.get(p.id)} /> : <span className="muted">{tr.lhNone}</span>}</td>
                    <td>{p.buildDays ? <LearnedValue l={p.buildDays} tr={tr} name={p.name} fieldLabel={f.buildDays} onAccept={() => acceptValue({ kind: "product", id: p.id, field: "buildDays" })} /> : <span className="muted">{tr.lhNone}</span>}</td>
                    <td>{p.fridayTarget ? <LearnedValue l={p.fridayTarget} tr={tr} name={p.name} fieldLabel={f.fridayTarget} show={(v) => `${fmt(v * 100)} %`} onAccept={() => acceptValue({ kind: "product", id: p.id, field: "fridayTarget" })} /> : <span className="muted">{tr.lhNone}</span>}</td>
                    <td><LearnedValue l={p.palletSize} tr={tr} name={p.name} fieldLabel={f.palletSize} enter={{ label: tr.lhEnterPallet, onClick: () => focusPalletCell(p.id) }} onAccept={() => acceptValue({ kind: "product", id: p.id, field: "palletSize" })} /></td>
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

/** Production type: the learned suggestion with its evidence; Accept puts it in the register as the user's value (which always wins). */
function TypeCell({ p, tr, base }: { p: LearnedProduct; tr: TrialLabels; base: RegisterRow | undefined }) {
  const t = p.productionType!;
  const label = t.value === "stock" ? tr.sbTypeStock : t.value === "order" ? tr.sbTypeOrder : null;
  return (
    <div className="lh-cell">
      {label ? <strong className="lh-value">{label}</strong> : <span className="muted">{tr.lhNone}</span>}
      {label && <><Chip tone={t.reliable ? "neutral" : "orange"}>{fill(tr.lhChipLearned, { n: t.evidence?.weeks ?? 0 })}</Chip><span className="lh-assumed">{tr.lhAssumed}</span></>}
      <span className="lh-evidence muted small">{fill(tr.sbRuns, { runs: t.runs, zero: fmt(t.shareZero * 100) })}</span>
      <span className="lh-evidence muted small">{t.basis === "volume" ? tr.sbBasisVolume : tr.sbBasisShare}</span>
      {!t.reliable && t.reason && <span className="lh-reason small">{tr.lhReasons[t.reason]}</span>}
      {label && base && <button type="button" className="button secondary small" aria-label={fill(tr.sbAcceptType, { name: p.name })} onClick={() => setRegisterValue(base, "productionType", t.value!)}>{tr.lhAccept}</button>}
    </div>
  );
}
