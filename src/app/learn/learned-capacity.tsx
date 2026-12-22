"use client";
// Capacity page: what the history says per line (typical / max per day and per shift, share of two-shift days), the suggested
// pallets per shift and shifts with evidence and Accept, and the seasonality as an information chart + table.
import type { Lang, TrialLabels } from "@/lib/i18n";
import { DataTable } from "../components/DataTable";
import { InfoNote } from "../components/InfoNote";
import { acceptValue } from "../learn-session";
import { fmt } from "../format";
import { useSettings } from "../settings-store";
import { LearnedValue, fill } from "./learned-parts";

export function LearnedCapacity({ tr, lang }: { tr: TrialLabels; lang: Lang }) {
  const [settings] = useSettings();
  const learned = settings.learned;
  if (!learned) return null;
  const c = tr.lhCapCols;
  const lines = [...learned.lines].sort((a, b) => a.line - b.line);
  const pct = (n: number) => `${fmt(n * 100)} %`;
  const day = (n: number) => (tr.weekdays as Record<number, string>)[n]?.slice(0, 3) ?? String(n);
  const lineName = (n: number) => `${tr.line} ${n} – ${tr.lineNames[n]}`;
  const season = learned.seasonality.byWeek;
  const top = Math.max(1, ...season.map((s) => s.avgCartons));

  return (
    <section className="card learned-section" aria-labelledby="lh-cap-title">
      <h2 id="lh-cap-title">{tr.lhCapTitle}</h2>
      <p className="muted small">{tr.lhCapIntro}</p>
      {lines.length === 0 ? <p>{tr.lhNoLines}</p> : (
        <DataTable caption={tr.lhCapTitle} suffix={tr.scrollTable} className="lh-table">
          <thead><tr><th scope="col">{c.line}</th><th scope="col">{c.perDay}</th><th scope="col">{c.perShift}</th><th scope="col">{c.twoShift}</th><th scope="col">{c.sugPallets}</th><th scope="col">{c.sugShifts}</th></tr></thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.line}>
                <th scope="row">{lineName(l.line)}</th>
                <td className="num">{fmt(l.typicalCartonsPerDay)} / {fmt(l.maxCartonsPerDay)}</td>
                <td className="num">{l.typicalPalletsPerShift !== undefined ? `${fmt(l.typicalPalletsPerShift)} / ${fmt(l.maxPalletsPerShift ?? 0)}` : l.perShift ? `${fmt(l.perShift.typical)} / ${fmt(l.perShift.max)} ${tr.cartons.toLowerCase()}` : "–"}</td>
                <td className="num">{pct(l.shareTwoShiftDays)}</td>
                <td><LearnedValue l={l.palletsPerShift} tr={tr} name={lineName(l.line)} fieldLabel={c.sugPallets} enter={{ label: tr.lhEnterPallets }} onAccept={() => acceptValue({ kind: "line", line: l.line, field: "palletsPerShift" })} /></td>
                <td><LearnedValue l={l.shiftsDefault} tr={tr} name={lineName(l.line)} fieldLabel={c.sugShifts} show={(v) => fill(tr.lhShiftsValue, { n: v })} onAccept={() => acceptValue({ kind: "line", line: l.line, field: "shiftsDefault" })} /></td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
      {lines.some((l) => l.groupByWeekday.length > 0) && (
        <details className="lh-details">
          <summary>{tr.lhGroupDays}</summary>
          <ul className="small">
            {lines.flatMap((l) => l.groupByWeekday.map((g) => <li key={`${l.line}-${g.weekday}`}>{lineName(l.line)} · {day(g.weekday)}: {g.group} ({pct(g.share)})</li>))}
          </ul>
        </details>
      )}
      {season.length > 0 && (
        <div className="lh-season">
          <h3>{tr.lhSeasonTitle}</h3>
          <p className="muted small">{tr.lhSeasonNote}</p>
          <svg className="lh-season-chart" viewBox={`0 0 ${season.length * 6} 40`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
            {season.map((s, i) => <rect key={s.isoWeek} x={i * 6 + 1} y={40 - (s.avgCartons / top) * 38} width={4} height={(s.avgCartons / top) * 38} />)}
          </svg>
          <details className="lh-details">
            <summary>{tr.lhSeasonShow}</summary>
            <DataTable caption={tr.lhSeasonTitle} suffix={tr.scrollTable}>
              <thead><tr><th scope="col">{tr.lhSeasonCols.week}</th><th scope="col">{tr.lhSeasonCols.avg}</th></tr></thead>
              <tbody>{season.map((s) => <tr key={s.isoWeek}><th scope="row">{s.isoWeek}</th><td className="num">{fmt(s.avgCartons)}</td></tr>)}</tbody>
            </DataTable>
          </details>
        </div>
      )}
      <InfoNote>{lang === "sv" ? "Kapacitet räknas i pallar." : "Capacity is counted in pallets."}</InfoNote>
    </section>
  );
}
