// The plan tables. Plain component, used by the normal home page (server) and
// by the trial upload page (browser).
import type { Line, PlanItem } from "@/lib/planning";

export interface PlanViewLabels {
  line: string;
  lineNames: Record<number, string>;
  product: string;
  cartons: string;
  nothingOnLine: string;
  problems: string;
  total: string;
}

export function PlanView({ lines, totalCartons, problems, labels: tr }: {
  lines: { line: Line; items: PlanItem[] }[];
  totalCartons: number;
  problems: string[];
  labels: PlanViewLabels;
}) {
  return (
    <>
      {problems.length > 0 && (
        <section className="alert warn" aria-labelledby="problems">
          <h2 id="problems">{tr.problems}</h2>
          <ul>{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
        </section>
      )}
      <div className="lines">
        {lines.map(({ line, items }) => (
          <section key={line} className="card" aria-labelledby={`line-${line}`}>
            <h2 id={`line-${line}`}>{tr.line} {line} – {tr.lineNames[line]}</h2>
            {items.length === 0 ? (
              <p className="muted">{tr.nothingOnLine}</p>
            ) : (
              <table>
                <thead><tr><th scope="col">{tr.product}</th><th scope="col" className="num">{tr.cartons}</th></tr></thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i.product}><td>{i.product}</td><td className="num">{i.cartons}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        ))}
      </div>
      <p className="total">{tr.total}: <strong>{totalCartons}</strong> {tr.cartons.toLowerCase()}</p>
    </>
  );
}
