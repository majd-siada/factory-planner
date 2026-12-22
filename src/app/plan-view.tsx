// The plan tables. Plain component, used by the normal home page (server) and
// by the trial upload page (browser).
import type { Line, PlanItem as EngineItem } from "@/lib/planning";
import { formatQuantity } from "@/lib/products";

/** Numbers the engine adds per row. All optional: plans stored before they existed lack them. */
export interface PlanItemExtras {
  reserve?: number;
  available?: number; // may be negative
  netRequirement?: number;
  rounded?: number; // cartons after pallet rounding
  pallets?: number;
  palletSize?: number;
  batchSource?: "setting" | "register" | "default";
  assumed?: boolean; // the pallet size is a default: show "assumed, confirm"
}
type PlanItem = EngineItem & PlanItemExtras;

export interface PlanViewLabels {
  pvReserve: string; pvAvailable: string; pvNet: string; pvRounded: string; pvPalletsOf: string; pvNegative: string; dAssumed: string; dAssumedHelp: string;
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
  const all = lines.flatMap(({ items }) => items as PlanItem[]);
  const has = (k: keyof PlanItemExtras) => all.some((i) => i[k] !== undefined);
  const withReserve = has("reserve"), withAvail = has("available"), withNet = has("netRequirement"), withRounded = has("rounded");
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
                    {withReserve && <th scope="col" className="num">{tr.pvReserve}</th>}
                    {withAvail && <th scope="col" className="num">{tr.pvAvailable}</th>}
                    <th scope="col" className="num">{tr.colOrders}</th>
                    <th scope="col" className="num">{tr.colAhead}</th>
                    {withNet && <th scope="col" className="num">{tr.pvNet}</th>}
                    {withRounded && <th scope="col" className="num">{tr.pvRounded}</th>}
                    <th scope="col" className="num">{tr.colSuggested}</th>
                    <th scope="col" className="num">{tr.colPlanner}</th>
                    <th scope="col" className="num">{tr.colQuantity}</th>
                    {withWhy && <th scope="col">{tr.colWhy}</th>}
                  </tr>
                </thead>
                <tbody>
                  {(items as PlanItem[]).map((i) => (
                    <tr key={i.id}>
                      <td>{i.product} <span className="muted small">{i.id}</span></td>
                      <td className={`num plain${i.stock < 0 ? " negative" : ""}`}>{i.stock}</td>
                      {withReserve && <td className="num plain">{i.reserve ?? "–"}</td>}
                      {withAvail && (
                        <td className={`num plain${(i.available ?? 0) < 0 ? " negative" : ""}`}>
                          {i.available ?? "–"}
                          {(i.available ?? 0) < 0 && <span className="sr-only"> ({tr.pvNegative})</span>}
                        </td>
                      )}
                      <td className="num plain">{i.orders}</td>
                      <td className="num plain">{i.ordersAhead}</td>
                      {withNet && <td className="num plain">{i.netRequirement ?? "–"}</td>}
                      {withRounded && (
                        <td className="num plain">
                          {i.rounded ?? "–"}
                          {i.pallets !== undefined && i.palletSize !== undefined && (
                            <span className="small muted block">{tr.pvPalletsOf.replace("{pallets}", String(i.pallets)).replace("{size}", String(i.palletSize))}</span>
                          )}
                          {i.assumed && <span className="badge assumed" title={tr.dAssumedHelp}>{tr.dAssumed}</span>}
                        </td>
                      )}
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
