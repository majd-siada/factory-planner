import { getLang } from "@/lib/lang";
import { t } from "@/lib/i18n";
import { loadDashboard } from "@/lib/inventory-source";
import type { InventoryItem, ParamKey } from "@/lib/inventory-types";
import { ProjectionChart } from "./projection-chart";
import { PageHeader } from "../components/PageHeader";
import { ScrollRegion } from "../components/ScrollRegion";
import { Chip } from "../components/Chip";
import { BacktestCard } from "./backtest-card";
import { KpiPanel } from "./kpi-panel";
import { isTrialMode } from "@/lib/mode";
import { addDays, factoryNow } from "@/lib/dates";
import { trialLabels } from "@/lib/i18n";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const lang = await getLang();
  const tr = t(lang);
  const today = factoryNow().date;
  const kpi = <KpiPanel tr={trialLabels(lang)} lang={lang} trial={isTrialMode()} defaultFrom={addDays(today, -90)} defaultTo={today} />;
  // The trial has no database, so only the key figures (from an uploaded file) are available there.
  if (isTrialMode()) return (<><PageHeader eyebrow={tr.shellEyebrow} title={tr.dashTitle} subtitle={tr.dashSubtitle} />{kpi}<BacktestCard tr={trialLabels(lang)} /></>);
  const data = await loadDashboard(lang);
  if (!data.ok) {
    return (
      <>
        <PageHeader eyebrow={tr.shellEyebrow} title={tr.dashTitle} />
        <div className="alert error" role="alert"><strong>{tr.dashLoadFailed}:</strong> {data.error}</div>
      </>
    );
  }
  const { inventory, projection, stub } = data;
  const { items } = inventory;
  const sum = (f: (i: InventoryItem) => number) => items.reduce((a, i) => a + f(i), 0);
  const totals = inventory.totals ?? {
    onHand: sum((i) => i.onHand), reserved: sum((i) => i.reserved), available: sum((i) => i.available), incoming: sum((i) => i.incoming),
    safety: sum((i) => i.params.safety?.value ?? 0), reserve: sum((i) => i.reserve), forecast: sum((i) => i.forecast.total),
    plannedProduction: sum((i) => i.plannedProduction ?? i.recommended), inProgress: sum((i) => i.inProgress ?? 0), recommended: sum((i) => i.recommended),
  };

  const cards: [string, number][] = [
    [tr.dOnHand, totals.onHand], [tr.dAvailable, totals.available], [tr.dReserved, totals.reserved],
    [tr.dSafety, totals.safety], [tr.dReserve, totals.reserve], [tr.dForecast, totals.forecast],
    [tr.dPlanned, totals.plannedProduction], [tr.dInProgress, totals.inProgress], [tr.dIncoming, totals.incoming],
  ];
  const below = items.filter((i) => i.status === "reorder" || i.status === "shortage");
  const excess = items.filter((i) => i.status === "excess");

  const Assumed = ({ item, param }: { item: InventoryItem; param: ParamKey }) =>
    item.params[param]?.assumed ? <span className="badge assumed" title={tr.dAssumedHelp}>{tr.dAssumed}</span> : null;

  const assumedOf = (item: InventoryItem) => (Object.entries(item.params) as [ParamKey, { assumed: boolean }][]).filter(([, v]) => v.assumed).map(([k]) => k);

  const Why = ({ item }: { item: InventoryItem }) => (
    <details className="why-panel">
      <summary>{tr.dWhy}<span className="sr-only"> {tr.dWhyFor} {item.name}</span></summary>
      <p className="small muted">
        {tr.dBreakdown(item.onHand, item.reserve, item.reserved, item.available, item.incoming, item.position)}
      </p>
      {item.params.batchSize?.value != null && (
        <p className="small muted">
          {tr.palletSizeLabel}: {item.params.batchSize.value}{" "}
          {item.params.batchSize.assumed && <span className="badge assumed" title={tr.dAssumedHelp}>{tr.dAssumed}</span>}{" "}
          <a href={`/register#row-${item.id}`}>{tr.palletSizeEdit}</a>
        </p>
      )}
      <p>{item.explanation}</p>
      {assumedOf(item).length > 0 && (
        <p className="small muted">
          {assumedOf(item).map((a) => tr.dParamNames[a] ?? a).join(", ")}: <span className="badge assumed">{tr.dAssumed}</span>
        </p>
      )}
    </details>
  );

  const List = ({ rows, empty, id, title }: { rows: InventoryItem[]; empty: string; id: string; title: string }) => (
    <section className="card" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {rows.length === 0 ? <p className="muted">{empty}</p> : (
        <ul className="plain-list">
          {rows.map((i) => (
            <li key={i.id}>
              <strong>{i.name}</strong> <span className="muted small">{i.id}</span>
              <div className="small">{tr.dAvailable} <span className={i.available < 0 ? "negative" : undefined}>{i.available}{i.available < 0 ? ` (${tr.dNegative})` : ""}</span> · {tr.dTarget} {i.target}</div>
              <Why item={i} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <>
      <PageHeader eyebrow={tr.shellEyebrow} title={tr.dashTitle} subtitle={tr.dashSubtitle} status={<Chip>{tr.dashAsOf} {inventory.date}</Chip>} />
      {[...new Set([...inventory.problems, ...(projection.problems ?? [])])].length > 0 && (
        <section className="alert warn" aria-labelledby="dprob">
          <h2 id="dprob">{tr.problems}</h2>
          <ul>{[...new Set([...inventory.problems, ...(projection.problems ?? [])])].map((p) => <li key={p}>{p}</li>)}</ul>
        </section>
      )}
      {stub && <div className="alert warn" role="status">{tr.dashStubNote}</div>}

      <section aria-label={tr.dashTitle}>
        <dl className="stat-grid">
          {cards.map(([label, value]) => (
            <div key={label} className="stat"><dt>{label}</dt><dd>{value}</dd></div>
          ))}
        </dl>
      </section>

      <div className="lines wide">
        <List rows={below} empty={tr.dNoneBelow} id="below" title={tr.dBelowTarget} />
        <List rows={excess} empty={tr.dNoneExcess} id="excess" title={tr.dExcess} />
      </div>

      <section className="card" aria-labelledby="proj">
        <h2 id="proj">{tr.dProjection}</h2>
        <p className="muted small">{tr.dProjectionDesc(projection.days)}</p>
        <ProjectionChart
          data={projection}
          labels={{ scrollTable: tr.scrollTable, title: tr.dProjection, description: tr.dProjectionDesc(projection.days), projected: tr.dProjected, date: tr.dDate, target: tr.dTarget }}
        />
      </section>

      {kpi}

      <section className="card" aria-labelledby="all">
        <h2 id="all">{tr.dAllProducts}</h2>
        <ScrollRegion label={tr.dAllProducts} suffix={tr.scrollTable}>
          <table>
            <thead>
              <tr>
                <th scope="col">{tr.product}</th><th scope="col">{tr.dStatus}</th>
                <th scope="col" className="num">{tr.dOnHand}</th><th scope="col" className="num">{tr.dReserve}</th><th scope="col" className="num">{tr.dAvailable}</th>
                <th scope="col" className="num">{tr.dSafety}</th><th scope="col" className="num">{tr.dTarget}</th>
                <th scope="col" className="num">{tr.dForecast}</th><th scope="col" className="num">{tr.dPlanned}</th>
                <th scope="col">{tr.colWhy}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id}>
                  <th scope="row">{i.name} <span className="muted small">{i.id}</span></th>
                  <td>{tr.dStatusNames[i.status] ?? i.status}</td>
                  <td className="num plain">{i.onHand}</td>
                  <td className="num plain">{i.reserve} <Assumed item={i} param="reserve" /></td>
                  <td className={`num plain${i.available < 0 ? " negative" : ""}`}>{i.available}{i.available < 0 && <span className="sr-only"> ({tr.dNegative})</span>}</td>
                  <td className="num plain">{i.params.safety?.value ?? "–"} <Assumed item={i} param="safety" /></td>
                  <td className="num plain">{i.target}</td>
                  <td className="num plain">{i.forecast.total}</td>
                  <td className="num plain">{i.plannedProduction ?? i.recommended}</td>
                  <td><Why item={i} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      </section>
    </>
  );
}
