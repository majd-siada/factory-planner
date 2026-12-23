"use client";
// Information card: the replay of the engine against the planner's own plan (before / after calibration, calibration vs hold-out weeks,
// per production type and per line). Shown only when a report exists; the figures come from the engine, nothing is calculated here.
import type { TrialLabels } from "@/lib/i18n";
import type { Metrics } from "@/lib/stock-build-types";
import { DataTable } from "../components/DataTable";
import { fill } from "../learn/learned-parts";
import { fmt } from "../format";
import { useSettings } from "../settings-store";

const pct = (n: number | null) => (n === null ? "–" : `${fmt(n * 100)} %`);

export function BacktestCard({ tr }: { tr: TrialLabels }) {
  const [settings] = useSettings();
  const report = settings.learned?.backtest;
  if (!report) return null;
  const c = tr.btCols;
  const rows: { label: string; m: Metrics | undefined }[] = [
    { label: `${tr.btBefore} (${tr.btHoldout.replace("{from}", report.holdout.fromWeek).replace("{to}", report.holdout.toWeek)})`, m: report.before },
    { label: `${tr.btAfter} (${tr.btHoldout.replace("{from}", report.holdout.fromWeek).replace("{to}", report.holdout.toWeek)})`, m: report.after },
    { label: tr.btTrainBefore, m: report.trainBefore },
    { label: tr.btTrainAfter, m: report.trainAfter },
    { label: `${tr.btByType}: ${tr.sbTypeStock}`, m: report.byType.stock },
    { label: `${tr.btByType}: ${tr.sbTypeOrder}`, m: report.byType.order },
    ...Object.entries(report.byLine).map(([line, m]) => ({ label: `${tr.btByLine}: ${tr.line} ${line}`, m })),
  ];
  return (
    <section className="card" aria-labelledby="bt-title">
      <h2 id="bt-title">{tr.btTitle}</h2>
      <p className="muted small">{tr.btIntro}</p>
      <p className="explain-box" role="status">{tr.btRecommend[report.recommendation]}</p>
      <p className="small">{fill(tr.btTrain, { from: report.train.fromWeek, to: report.train.toWeek })} · {fill(tr.btHoldout, { from: report.holdout.fromWeek, to: report.holdout.toWeek })}</p>
      <DataTable caption={tr.btTitle} suffix={tr.scrollTable} className="bt-table">
        <thead><tr><th scope="col">{c.set}</th><th scope="col" className="num">{c.agreement}</th><th scope="col" className="num">{c.pallet}</th><th scope="col" className="num">{c.pct20}</th><th scope="col" className="num">{c.shortage}</th><th scope="col" className="num">{c.excess}</th><th scope="col" className="num">{c.engine}</th><th scope="col" className="num">{c.planner}</th><th scope="col" className="num">{c.n}</th></tr></thead>
        <tbody>
          {rows.filter((r) => r.m).map(({ label, m }) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td className="num">{pct(m!.produceAgreement)}</td><td className="num">{pct(m!.withinOnePallet)}</td><td className="num">{pct(m!.within20pct)}</td>
              <td className="num">{pct(m!.shortageRate)}</td><td className="num">{pct(m!.excessRate)}</td>
              <td className="num">{fmt(m!.cartonsEngine)}</td><td className="num">{fmt(m!.cartonsPlanner)}</td><td className="num">{fmt(m!.n)}</td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </section>
  );
}
