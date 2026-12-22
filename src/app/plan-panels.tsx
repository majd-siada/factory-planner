// Panels shown with the plan: register check (warnings), production group per line,
// and the "needs manual add" list. Plain components: no business logic, they only
// show what the server decided (src/lib/groups.ts, compareRegister).
import type { LineGroupChoice, RegisterCheck } from "@/lib/register-types";
import type { PlanItem } from "@/lib/planning";

export interface PanelLabels {
  checkTitle: string; checkUnknown: string; checkIncomplete: string; checkOpenRow: string; checkNote: string; checkAllOk: string;
  checkFieldNames: Record<string, string>;
  groupTitle: string; groupChosen: string; groupAuto: string; groupManual: string; groupOverride: string; save: string; groupNone: string; groupRequirement: string;
  needsManualAddTitle: string; needsManualAddHelp: string; lineNames: Record<number, string>; line: string; product: string; cartons: string; none: string;
}

export function RegisterCheckPanel({ check, labels: tr }: { check: RegisterCheck; labels: PanelLabels }) {
  const empty = check.unknown.length === 0 && check.incomplete.length === 0;
  return (
    <section className={`alert ${empty ? "ok" : "warn"}`} aria-labelledby="regcheck" role="status">
      <h2 id="regcheck">{tr.checkTitle}</h2>
      {empty ? <p>{tr.checkAllOk}</p> : (
        <>
          <p className="small">{tr.checkNote}</p>
          {check.unknown.length > 0 && (
            <>
              <h3>{tr.checkUnknown}</h3>
              <ul>
                {check.unknown.map((p) => (
                  <li key={p.id}>{p.name} <span className="muted small">{p.id}</span> – <a href={p.registerRowLink}>{tr.checkOpenRow}</a></li>
                ))}
              </ul>
            </>
          )}
          {check.incomplete.length > 0 && (
            <>
              <h3>{tr.checkIncomplete}</h3>
              <ul>
                {check.incomplete.map((p) => (
                  <li key={p.id}>
                    {p.name} <span className="muted small">{p.id}</span>: {p.missing.map((f) => tr.checkFieldNames[f] ?? f).join(", ")} – <a href={p.registerRowLink}>{tr.checkOpenRow}</a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}

/** One block per line (1 and 2): the chosen group, and (when `onOverride` is given) a control to pick another. */
export function GroupPanel({ groups, labels: tr, onOverride, action, busy }: {
  groups: LineGroupChoice[];
  labels: PanelLabels;
  onOverride?: (line: 1 | 2, group: string) => void; // "" = back to automatic
  action?: (formData: FormData) => Promise<void>; // normal mode: a server action instead of onOverride
  busy?: boolean;
}) {
  return (
    <section className="card" aria-labelledby="groups">
      <h2 id="groups">{tr.groupTitle}</h2>
      <div className="group-grid">
        {groups.map((g) => (
          <div key={g.line}>
            <h3>{tr.line} {g.line} – {tr.lineNames[g.line]}</h3>
            {g.chosen === null ? <p className="muted">{tr.groupNone}</p> : (
              <p>
                {tr.groupChosen}: <strong>{g.chosen}</strong>{" "}
                <span className="badge">{g.overridden ? tr.groupManual : tr.groupAuto}</span>
              </p>
            )}
            {g.candidates.length > 0 && (
              <ul className="small plain-list">
                {g.candidates.map((c) => <li key={c.group}>{c.group}: {c.requirement} {tr.groupRequirement}</li>)}
              </ul>
            )}
            {action && g.candidates.length > 0 && (
              <form action={action} className="small">
                <input type="hidden" name="line" value={g.line} />
                <label>
                  {tr.groupOverride}
                  <select name="group" defaultValue={g.overridden ? g.chosen ?? "" : ""}>
                    <option value="">{tr.groupAuto}</option>
                    {g.candidates.map((c) => <option key={c.group} value={c.group}>{c.group}</option>)}
                  </select>
                </label>
                <button type="submit" className="secondary">{tr.save}</button>
              </form>
            )}
            {onOverride && g.candidates.length > 0 && (
              <label className="small">
                {tr.groupOverride}
                <select value={g.overridden ? g.chosen ?? "" : ""} disabled={busy} onChange={(e) => onOverride(g.line, e.target.value)}>
                  <option value="">{tr.groupAuto}</option>
                  {g.candidates.map((c) => <option key={c.group} value={c.group}>{c.group}</option>)}
                </select>
              </label>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

export function NeedsManualAdd({ items, labels: tr }: { items: PlanItem[]; labels: PanelLabels }) {
  return (
    <section className="card" aria-labelledby="manualadd">
      <h2 id="manualadd">{tr.needsManualAddTitle}</h2>
      <p className="muted small">{tr.needsManualAddHelp}</p>
      {items.length === 0 ? <p className="muted">{tr.none}</p> : (
        <table>
          <thead><tr><th scope="col">{tr.product}</th><th scope="col" className="num">{tr.cartons}</th></tr></thead>
          <tbody>{items.map((i) => <tr key={i.id}><th scope="row">{i.product} <span className="muted small">{i.id}</span></th><td className="num plain">{i.quantity ?? i.cartons}</td></tr>)}</tbody>
        </table>
      )}
    </section>
  );
}
