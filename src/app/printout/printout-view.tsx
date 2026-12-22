"use client";
// Floor printout: what goes into the PlayPlan PDF, a preview of the plan, and the export button.
import Link from "next/link";
import { useState } from "react";
import type { Lang, TrialLabels } from "@/lib/i18n";
import { Chip } from "../components/Chip";
import { InfoNote } from "../components/InfoNote";
import { PageHeader } from "../components/PageHeader";
import { SideCard } from "../components/SideCard";
import { IconDownload } from "../components/icons";
import { downloadLivePdf, downloadTrialPdf, usePlanSource } from "../plan-session";
import type { PlanFailure } from "../plan-types";

export function PrintoutView({ tr, lang, trial, date, hasRun = true }: { tr: TrialLabels; lang: Lang; trial: boolean; date?: string; hasRun?: boolean }) {
  const src = usePlanSource({ trial, lang, date, tr, enabled: hasRun });
  const { plan } = src;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<PlanFailure | null>(null);
  const planDate = plan?.date ?? date ?? "";

  async function exportPdf() {
    setBusy(true); setFailure(null);
    setFailure(trial ? await downloadTrialPdf({ lang, tr }) : await downloadLivePdf({ lang, date: planDate, tr }));
    setBusy(false);
  }

  const shifts = [...(plan?.shifts ?? [])].sort((a, b) => a.line - b.line);
  return (
    <>
      <PageHeader
        eyebrow={`${tr.shellEyebrow}${plan ? ` / ${tr.weekWord} ${plan.week}` : ""}`}
        title={tr.poTitle}
        subtitle={tr.poSubtitle}
        status={plan ? <Chip tone="green">{planDate}</Chip> : <Chip>{tr.statusNone}</Chip>}
        actions={<button type="button" onClick={() => void exportPdf()} disabled={!plan || busy} aria-busy={busy}><IconDownload />{busy ? tr.poExporting : tr.poExport}</button>}
      />
      {failure && <div className="alert error" role="alert">{failure.message}</div>}
      <div className="split">
        <section className="card" aria-labelledby="po-preview">
          <h2 id="po-preview">{tr.poPreview}</h2>
          {!plan ? (
            <><p className="muted">{tr.poNeedPlan}</p><Link href="/workbook" className="btn">{tr.navWorkbook}</Link></>
          ) : shifts.map((s) => {
            const two = s.count === 2 || s.evening.length > 0;
            const parts = two ? [{ t: tr.shDay, items: s.day }, { t: tr.shEvening, items: s.evening }] : [{ t: s.line === 5 ? "" : tr.shDay, items: s.day }];
            return (
              <div key={s.line} className="po-line">
                <h3>{s.line} – {tr.lineNames[s.line]}</h3>
                {parts.map((p, i) => (
                  <div key={i}>
                    {p.t && <p className="eyebrow">{p.t}</p>}
                    {p.items.length === 0 ? <p className="muted small">{tr.poEmpty}</p> : (
                      <ul className="po-list">{p.items.map((it) => <li key={it.id}><span>{it.product} <span className="muted small">{it.id}</span></span><strong>{it.quantity ?? it.cartons}</strong></li>)}</ul>
                    )}
                  </div>
                ))}
              </div>
            );
          })}
        </section>
        <aside className="split-side" style={{ position: "static" }} aria-label={tr.poContents}>
          <SideCard eyebrow={tr.poContents}>
            <ul>{tr.poItems.map((x) => <li key={x}>{x}</li>)}</ul>
          </SideCard>
          <InfoNote>{tr.poNote}</InfoNote>
        </aside>
      </div>
      <InfoNote>{tr.footCartons}</InfoNote>
    </>
  );
}
