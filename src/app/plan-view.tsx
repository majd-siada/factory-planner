// The plan tables. Plain component, used by the normal home page (server) and
// by the trial upload page (browser).
import type { Line, PlanItem } from "@/lib/planning";
import { formatQuantity } from "@/lib/products";

export interface PlanViewLabels {
  line: string;
  lineNames: Record<number, string>;
  product: string;
  cartons: string;
  colStock: string;
  colOrders: string;
  colAhead: string;
  colSuggested: string;
  colPlanner: string;
  colQuantity: string;
  nothingOnLine: string;
  problems: string;
  total: string;
  colWhy?: string;
}

export function PlanView({ lines, totalCartons, problems, ruleText, labels: tr }: {
  lines: { line: Line; items: PlanItem[] }[];
  totalCartons: number;
  problems: string[];
  ruleText: string;
  labels: PlanViewLabels;
}) {
  const withWhy = lines.some(({ items }) => items.some((i) => i.explanation));
  return (
    <>
      {problems.length > 0 && (
        <section className="alert warn" aria-labelledby="problems">
          <h2 id="problems">{tr.problems}</h2>
          <ul>{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
        </section>
      )}
      <p className="muted small">{ruleText}</p>
      <div className="lines wide">
        {lines.map(({ line, items }) => (
          <section key={line} className="card" aria-labelledby={`line-${line}`}>
            <h2 id={`line-${line}`}>{tr.line} {line} – {tr.lineNames[line]}</h2>
            {items.length === 0 ? (
              <p className="muted">{tr.nothingOnLine}</p>
            ) : (
              <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{tr.product}</th>
                    <th scope="col" className="num">{tr.colStock}</th>
                    <th scope="col" className="num">{tr.colOrders}</th>
                    <th scope="col" className="num">{tr.colAhead}</th>
                    <th scope="col" className="num">{tr.colSuggested}</th>
                    <th scope="col" className="num">{tr.colPlanner}</th>
                    <th scope="col" className="num">{tr.colQuantity}</th>
                    {withWhy && <th scope="col">{tr.colWhy}</th>}
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i.id}>
                      <td>{i.product} <span className="muted small">{i.id}</span></td>
                      <td className={`num plain${i.stock < 0 ? " negative" : ""}`}>{i.stock}</td>
                      <td className="num plain">{i.orders}</td>
                      <td className="num plain">{i.ordersAhead}</td>
                      <td className="num plain">{i.cartons}</td>
                      <td className="num plain muted">{i.plannerPlan || "–"}</td>
                      {/* Plans saved before the register existed have no quantity/info. */}
                      <td className="num">{formatQuantity(i.quantity ?? i.cartons, i.info ?? {})}</td>
                      {withWhy && <td className="small why">{i.explanation ?? ""}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </section>
        ))}
      </div>
      <p className="total">{tr.total}: <strong>{totalCartons}</strong> {tr.cartons.toLowerCase()}</p>
    </>
  );
}
