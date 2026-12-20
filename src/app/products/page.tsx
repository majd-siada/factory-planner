import { saveLines } from "../actions";
import { getProductLines, latestPlanRun } from "@/lib/db";
import { t } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { LINES, suggestLine } from "@/lib/planning";
import { SubmitButton } from "../submit-button";

import { redirect } from "next/navigation";
import { isTrialMode } from "@/lib/mode";

export const dynamic = "force-dynamic";

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { saved } = await searchParams;
  if (isTrialMode()) redirect("/"); // no saved settings in the trial
  const tr = t(await getLang());
  const assigned = getProductLines();
  // Products from the latest file read, plus any saved earlier that are not in today's sheet.
  // Products are keyed by article number; names come from the latest file read.
  const fromFile = latestPlanRun()?.result?.products ?? [];
  const names = new Map(fromFile.map((p) => [p.id, p.name]));
  const products = [...new Set([...fromFile.map((p) => p.id), ...Object.keys(assigned)])].map((id) => ({ id, name: names.get(id) ?? id }));

  return (
    <>
      <h1>{tr.navProducts}</h1>
      <p className="muted">{tr.productsIntro}</p>
      {saved && <p className="alert ok" role="status">{tr.savedAndReplanned}</p>}
      {products.length === 0 ? (
        <p>{tr.productsEmpty}</p>
      ) : (
        <form action={saveLines} className="card">
          <table>
            <thead><tr><th scope="col">{tr.product}</th><th scope="col">{tr.line}</th></tr></thead>
            <tbody>
              {products.map(({ id, name }) => {
                const current = assigned[id];
                const isNew = !current;
                return (
                  <tr key={id} className={isNew ? "new" : ""}>
                    <td>
                      <label htmlFor={`line-${id}`}>{name}</label> <span className="muted small">{id}</span>
                      {isNew && <span className="badge">{tr.isNew}</span>}
                    </td>
                    <td>
                      <select id={`line-${id}`} name={`line:${id}`} defaultValue={current ?? suggestLine(name) ?? ""}>
                        <option value="">{tr.notAssigned}</option>
                        {LINES.map((l) => <option key={l} value={l}>{tr.line} {l} – {tr.lineNames[l]}</option>)}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <SubmitButton>{tr.save}</SubmitButton>
        </form>
      )}
    </>
  );
}
