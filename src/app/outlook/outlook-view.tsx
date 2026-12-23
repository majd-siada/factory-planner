"use client";
// Next week outlook: expected demand and the stock the plan would build, per line and product, with end-of-day stock per day.
// Everything comes from the local engine (worker); this page only shows it. The weekly total is the figure to trust.
import Link from "next/link";
import { Fragment, useEffect, useState } from "react";
import type { Lang, TrialLabels } from "@/lib/i18n";
import type { OutlookResponse } from "@/lib/stock-build-types";
import { Chip } from "../components/Chip";
import { DataTable } from "../components/DataTable";
import { InfoNote } from "../components/InfoNote";
import { KpiTile } from "../components/KpiTile";
import { PageHeader } from "../components/PageHeader";
import { IconBox, IconCalendar } from "../components/icons";
import { fmt } from "../format";
import { fill } from "../learn/learned-parts";
import { runLocal } from "../local/client";
import { hasStoredFile } from "../plan-session";
import { readTrialRegister } from "../register/trial-register";
import { readSettings, useSettings } from "../settings-store";

export function OutlookView({ tr, lang, trial }: { tr: TrialLabels; lang: Lang; trial: boolean }) {
  const [settings] = useSettings();
  const key = JSON.stringify(settings);
  const [data, setData] = useState<OutlookResponse | null>(null);
  const [state, setState] = useState<"busy" | "nofile" | "failed" | "ready">("busy");
  const [open, setOpen] = useState<Set<string>>(new Set());

  useEffect(() => {
    let stop = false;
    (async () => {
      if (!trial || !(await hasStoredFile())) { if (!stop) setState("nofile"); return; }
      setState("busy");
      try {
        const r = await runLocal<OutlookResponse>("outlook", { fields: {}, register: readTrialRegister(), settings: readSettings(), lang });
        if (stop) return;
        if (r.ok) { setData(r.value); setState("ready"); } else setState("failed");
      } catch { if (!stop) setState("failed"); }
    })();
    return () => { stop = true; };
  }, [trial, lang, key]);

  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const lines = [...(data?.lines ?? [])].sort((a, b) => a.line - b.line);
  const dayLabel = (date: string) => `${(tr.weekdays as Record<number, string>)[new Date(`${date}T00:00:00Z`).getUTCDay()]?.slice(0, 3) ?? ""} ${date.slice(5)}`;
  const typeChip = (t: "stock" | "order") => <Chip tone={t === "stock" ? "teal" : "neutral"}>{t === "stock" ? tr.sbTypeStock : tr.sbTypeOrder}</Chip>;
  const c = tr.olCols;

  return (
    <>
      <PageHeader eyebrow={tr.shellEyebrow} title={tr.olTitle} subtitle={tr.olSubtitle}
        status={data ? <Chip tone="neutral" dot>{fill(tr.olWeekOf, { n: data.week.isoWeek, date: data.week.monday })}</Chip> : undefined} />
      <div role="status" aria-live="polite">{state === "busy" && <p className="muted">{tr.olBusy}</p>}</div>
      {state === "nofile" && <div className="card"><p>{tr.olNoFile}</p><p><Link className="button" href="/workbook">{tr.olGoWorkbook}</Link></p></div>}
      {state === "failed" && <div className="alert error" role="alert">{tr.olFailed}</div>}
      {state === "ready" && data && (
        <>
          <section className="kpi-row" aria-label={tr.olTitle}>
            {lines.map((l) => (
              <KpiTile key={l.line} icon={<IconBox />} label={`${tr.line} ${l.line} – ${tr.lineNames[l.line]}`} value={fmt(l.weekTotalDemand)} unit={tr.cartons.toLowerCase()}
                caption={`${tr.olBuild}: ${fmt(l.weekTotalBuild)}`} />
            ))}
          </section>
          <InfoNote>{data.note || tr.olNote}</InfoNote>
          {data.adjustmentsApplied.length > 0 && <InfoNote>{fill(tr.olAdjustments, { names: data.adjustmentsApplied.join(", ") })}</InfoNote>}
          {lines.length === 0 && <p>{tr.olEmpty}</p>}
          {lines.map((l) => (
            <section key={l.line} className="outlook-line" aria-labelledby={`ol-${l.line}`}>
              <h2 id={`ol-${l.line}`}>{fill(tr.olLineHeading, { n: l.line })} – {tr.lineNames[l.line]}</h2>
              <p className="small muted"><IconCalendar /> {tr.olDemand}: <strong>{fmt(l.weekTotalDemand)}</strong> · {tr.olBuild}: <strong>{fmt(l.weekTotalBuild)}</strong></p>
              <DataTable caption={`${tr.olTitle} – ${tr.line} ${l.line}`} suffix={tr.scrollTable} className="lh-table">
                <thead><tr><th scope="col">{c.product}</th><th scope="col">{c.type}</th><th scope="col" className="num">{c.demand}</th><th scope="col" className="num">{c.confirmed}</th><th scope="col" className="num">{c.estimated}</th><th scope="col" className="num">{c.adjustment}</th><th scope="col" className="num">{c.build}</th><th scope="col">{c.days}</th></tr></thead>
                <tbody>
                  {l.products.map((p) => {
                    const id = `${l.line}-${p.id}`;
                    const expanded = open.has(id);
                    return (
                      <Fragment key={id}>
                        <tr>
                          <th scope="row"><span className="lh-name">{p.name}</span> <span className="muted small">{p.id}</span></th>
                          <td>{typeChip(p.productionType)}</td>
                          <td className="num">{fmt(p.weekDemand)}</td>
                          <td className="num">{fmt(p.confirmed)}</td>
                          <td className="num">{fmt(p.estimated)}</td>
                          <td className="num">{p.adjustment ? `${p.adjustment > 0 ? "+" : ""}${fmt(p.adjustment)}` : "–"}</td>
                          <td className="num"><strong>{fmt(p.build)}</strong></td>
                          <td>
                            <button type="button" className="secondary small-btn" aria-expanded={expanded} aria-controls={`days-${id}`} onClick={() => toggle(id)}>
                              {tr.olShowDays}<span className="sr-only"> {p.name}</span>
                            </button>
                          </td>
                        </tr>
                        {expanded && (
                          <tr id={`days-${id}`} className="days-row">
                            <td colSpan={8}>
                              <table className="dt days-table">
                                <caption className="sr-only">{c.days}: {p.name}</caption>
                                <thead><tr><th scope="col">{tr.olDayCols.date}</th><th scope="col" className="num">{tr.olDayCols.demand}</th><th scope="col" className="num">{tr.olDayCols.production}</th><th scope="col" className="num">{tr.olDayCols.endStock}</th></tr></thead>
                                <tbody>{p.days.map((d) => <tr key={d.date}><th scope="row">{dayLabel(d.date)}</th><td className="num">{fmt(d.demand)}</td><td className="num">{fmt(d.production)}</td><td className="num">{fmt(d.endStock)}</td></tr>)}</tbody>
                              </table>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </DataTable>
            </section>
          ))}
        </>
      )}
    </>
  );
}
