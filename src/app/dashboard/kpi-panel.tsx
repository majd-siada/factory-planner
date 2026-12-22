"use client";
// PPIC key figures. The browser sends the order file (trial) or nothing (normal mode: the server
// reads its configured order source) with the filters and the saved settings to POST /api/kpi and
// shows the answer. No figure is calculated here; each carries the server's explanation.
import { useState } from "react";
import type { TrialLabels } from "@/lib/i18n";
import { ScrollRegion } from "../components/ScrollRegion";
import { LINE_IDS, type KpiResult, type LineId, type SettingsError } from "@/lib/settings-types";
import { describeSettingsErrors } from "../settings-errors";
import { readSettings } from "../settings-store";
import { runLocal } from "../local/client";
import { hasStoredFile } from "../plan-session";
import { readTrialRegister } from "../register/trial-register";

type Props = { tr: TrialLabels; lang: string; trial: boolean; defaultFrom: string; defaultTo: string };

export function KpiPanel({ tr, lang, trial, defaultFrom, defaultTo }: Props) {
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const [line, setLine] = useState<"" | LineId>("");
  const [kpi, setKpi] = useState<KpiResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorSettings, setErrorSettings] = useState(false);

  async function load(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true); setError(null); setErrorSettings(false);
    try {
      if (trial) {
        // Trial: the key figures are calculated in the browser from the workbook stored there. Nothing is uploaded.
        if (!(await hasStoredFile())) { setError(tr.kpiNoFile); setKpi(null); return; }
        const r = await runLocal<KpiResult>("kpi", { fields: {}, register: readTrialRegister(), settings: readSettings(), lang: lang === "en" ? "en" : "sv", query: { from, to, ...(line ? { line } : {}) } });
        if (r.ok) { setKpi(r.value); return; }
        const errs = (r.errors ?? []) as { path?: string; code: string }[];
        const isSettings = r.status === 422 && errs.some((x) => x.path);
        setError(isSettings ? describeSettingsErrors(errs.filter((x) => x.path).map((x) => ({ path: x.path!, code: x.code as SettingsError["code"] })), tr) : tr.uploadErrors[r.error ?? "unreadable"] ?? tr.uploadErrors.unreadable);
        setErrorSettings(isSettings);
        setKpi(null);
        return;
      }
      // Normal mode: the server reads its configured order source.
      const data = new FormData();
      data.set("from", from); data.set("to", to); data.set("lang", lang);
      if (line) data.set("line", String(line));
      data.set("settings", JSON.stringify(readSettings()));
      const res = await fetch("/api/kpi", { method: "POST", body: data });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { errors?: { path?: string; id?: string; code: string }[] } | null;
        const errs = body?.errors ?? [];
        setError(res.status === 422 && errs.some((x) => x.path) ? describeSettingsErrors(errs.filter((x) => x.path).map((x) => ({ path: x.path!, code: x.code as SettingsError["code"] })), tr) : tr.uploadErrors.unreadable);
        setErrorSettings(res.status === 422 && errs.some((x) => x.path));
        setKpi(null);
        return;
      }
      setKpi((await res.json()) as KpiResult);
    } catch {
      setError(tr.uploadErrors.unreadable);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="kpi">
      <h2 id="kpi">{tr.kpiTitle}</h2>
      <p className="muted small">{tr.kpiIntro}</p>
      <form onSubmit={load} className="adj-form">
        <label>{tr.kpiFrom}<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} required /></label>
        <label>{tr.kpiTo}<input type="date" value={to} onChange={(e) => setTo(e.target.value)} required /></label>
        <label>
          {tr.kpiLine}
          <select value={line} onChange={(e) => setLine(e.target.value === "" ? "" : (Number(e.target.value) as LineId))}>
            <option value="">{tr.kpiAllLines}</option>
            {LINE_IDS.map((l) => <option key={l} value={l}>{l} – {tr.lineNames[l]}</option>)}
          </select>
        </label>
        <button type="submit" disabled={busy} aria-busy={busy}>{busy ? tr.working : tr.kpiUpload}</button>
      </form>
      {error && <div className="alert error" role="alert">{error}{errorSettings && <> <a href="/capacity">{tr.navCapacity}</a></>}{!errorSettings && error === tr.kpiNoFile && <> <a href="/workbook">{tr.navWorkbook}</a></>}</div>}
      {kpi && <KpiResults kpi={kpi} tr={tr} />}
    </section>
  );
}

const Why = ({ text, tr }: { text: string; tr: TrialLabels }) => (
  <details className="why-panel"><summary>{tr.kpiWhy}</summary><p className="small">{text}</p></details>
);
const pct = (v: number | null) => (v === null ? "–" : `${Math.round(v * 10) / 10} %`);

function ByTable({ title, data, tr, fmt = (v: number) => String(v) }: { title: string; data: Record<string, number>; tr: TrialLabels; fmt?: (v: number) => string }) {
  const rows = Object.entries(data).sort(([a], [b]) => a.localeCompare(b));
  if (rows.length === 0) return null;
  return (
    <ScrollRegion label={title} suffix={tr.scrollTable}>
      <table>
        <caption className="sr-only">{title}</caption>
        <thead><tr><th scope="col">{title}</th><th scope="col" className="num">{tr.kpiTotal}</th></tr></thead>
        <tbody>{rows.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td className="num plain">{fmt(v)}</td></tr>)}</tbody>
      </table>
    </ScrollRegion>
  );
}

function KpiResults({ kpi, tr }: { kpi: KpiResult; tr: TrialLabels }) {
  const lineName = (k: string) => (tr.lineNames[Number(k)] ? `${k} – ${tr.lineNames[Number(k)]}` : k);
  const byLine = (d: Record<string, number>) => Object.fromEntries(Object.entries(d).map(([k, v]) => [lineName(k), v]));
  return (
    <div className="kpi-results">
      <dl className="stat-grid">
        <div className="stat"><dt>{tr.kpiShortages}</dt><dd>{kpi.shortages.count}</dd></div>
        <div className="stat"><dt>{tr.kpiExcess}</dt><dd>{kpi.excessDays.count}</dd></div>
        <div className="stat"><dt>{tr.kpiNotProduced}</dt><dd>{kpi.notProducedCartons.total}</dd></div>
        <div className="stat"><dt>{tr.ovAccuracyTitle}</dt><dd>{pct(kpi.forecastAccuracy.accuracyPct)}</dd></div>
        <div className="stat"><dt>{tr.kpiAccuracy}</dt><dd>{pct(kpi.forecastAccuracy.wape)}</dd></div>
        <div className="stat"><dt>{tr.kpiPlanMatch}</dt><dd>{pct(kpi.planMatchPct.overall)}</dd></div>
      </dl>

      <h3>{tr.kpiShortages}</h3>
      <Why text={kpi.shortages.explanation} tr={tr} />
      <div className="group-grid">
        <ByTable title={tr.kpiByLine} data={byLine(kpi.shortages.byLine)} tr={tr} />
        <ByTable title={tr.kpiByWeek} data={kpi.shortages.byWeek} tr={tr} />
      </div>
      {kpi.shortages.rows.length === 0 ? <p className="muted">{tr.kpiNoData}</p> : (
        <ScrollRegion label={tr.kpiShortages} suffix={tr.scrollTable}>
          <table>
            <thead><tr><th scope="col">{tr.kpiDate}</th><th scope="col">{tr.product}</th><th scope="col">{tr.line}</th><th scope="col" className="num">{tr.kpiUnmet}</th></tr></thead>
            <tbody>{kpi.shortages.rows.slice(0, 200).map((r, i) => <tr key={i}><td>{r.date}</td><td>{r.productId}</td><td>{r.line ?? "–"}</td><td className="num plain negative">{r.unmet}</td></tr>)}</tbody>
          </table>
        </ScrollRegion>
      )}

      <h3>{tr.kpiExcess}</h3>
      <Why text={kpi.excessDays.explanation} tr={tr} />
      <div className="group-grid">
        <ByTable title={tr.kpiByLine} data={byLine(kpi.excessDays.byLine)} tr={tr} />
        <ByTable title={tr.kpiByWeek} data={kpi.excessDays.byWeek} tr={tr} />
      </div>

      <h3>{tr.kpiNotProduced}</h3>
      <Why text={kpi.notProducedCartons.explanation} tr={tr} />
      <div className="group-grid">
        <ByTable title={tr.kpiByLine} data={byLine(kpi.notProducedCartons.byLine)} tr={tr} />
        <ByTable title={tr.kpiByWeek} data={kpi.notProducedCartons.byWeek} tr={tr} />
      </div>

      <h3>{tr.kpiPlannedVsRequired}</h3>
      <Why text={kpi.plannedVsRequired.explanation} tr={tr} />
      <div className="group-grid">
        {([["byWeek", tr.kpiByWeek], ["byLine", tr.kpiByLine]] as const).map(([k, title]) => {
          const rows = Object.entries(kpi.plannedVsRequired[k]);
          return rows.length === 0 ? null : (
            <ScrollRegion key={k} label={`${tr.kpiPlannedVsRequired}: ${title}`} suffix={tr.scrollTable}>
              <table>
                <caption className="sr-only">{title}</caption>
                <thead><tr><th scope="col">{title}</th><th scope="col" className="num">{tr.kpiPlanned}</th><th scope="col" className="num">{tr.kpiRequired}</th></tr></thead>
                <tbody>{rows.map(([key, v]) => <tr key={key}><th scope="row">{k === "byLine" ? lineName(key) : key}</th><td className="num plain">{v.planned}</td><td className="num plain">{v.required}</td></tr>)}</tbody>
              </table>
            </ScrollRegion>
          );
        })}
      </div>

      <h3>{tr.kpiUtilisation}</h3>
      <Why text={kpi.utilisation.explanation} tr={tr} />
      <ScrollRegion label={tr.kpiUtilisation} suffix={tr.scrollTable}>
        <table>
          <thead><tr><th scope="col">{tr.line}</th><th scope="col" className="num">{tr.kpiPallets}</th><th scope="col" className="num">{tr.kpiCapacity}</th><th scope="col" className="num">{tr.kpiShare}</th></tr></thead>
          <tbody>
            {Object.entries(kpi.utilisation.byLine).map(([k, v]) => (
              <tr key={k}>
                <th scope="row">{lineName(k)}</th><td className="num plain">{v.pallets}</td>
                <td className="num plain">{v.capacityPallets ?? <span className="badge assumed">{tr.kpiCapMissing}</span>}</td>
                <td className="num plain">{pct(v.pct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>

      <h3>{tr.ovAccuracyTitle}</h3>
      <Why text={kpi.forecastAccuracy.explanation} tr={tr} />
      <div className="group-grid">
        <ByTable title={tr.kpiByLine} data={byLine(kpi.forecastAccuracy.accuracyPctByLine ?? {})} tr={tr} fmt={(v) => `${v} %`} />
        <ByTable title={tr.kpiByWeek} data={kpi.forecastAccuracy.accuracyPctByWeek ?? {}} tr={tr} fmt={(v) => `${v} %`} />
      </div>

      <h3>{tr.kpiPlanMatch}</h3>
      <Why text={kpi.planMatchPct.explanation} tr={tr} />
      <div className="group-grid">
        <ByTable title={tr.kpiByLine} data={byLine(kpi.planMatchPct.byLine)} tr={tr} fmt={(v) => `${v} %`} />
        <ByTable title={tr.kpiByWeek} data={kpi.planMatchPct.byWeek} tr={tr} fmt={(v) => `${v} %`} />
      </div>
    </div>
  );
}
