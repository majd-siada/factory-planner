import type { ReactNode } from "react";

export interface ExplainLine { label: string; value: string; sign?: "+" | "−" | "=" }

/** "Why N cartons?": the arithmetic line by line, a tinted plain-language box, "planner has the final say". Every figure comes from the engine. */
export function ExplainPanel({ title, lines, summary, finalSay, action }: { title: string; lines: ExplainLine[]; summary?: string; finalSay: string; action?: ReactNode }) {
  return (
    <section className="explain-panel" aria-label={title}>
      <h3>{title}</h3>
      <dl className="explain-lines">
        {lines.map((l, i) => (
          <div key={i} className={l.sign === "=" ? "explain-line total" : "explain-line"}>
            <dt>{l.sign && <span className="explain-sign" aria-hidden="true">{l.sign}</span>} {l.label}</dt>
            <dd>{l.value}</dd>
          </div>
        ))}
      </dl>
      {summary && <p className="explain-box">{summary}</p>}
      <p className="explain-final">{finalSay}</p>
      {action}
    </section>
  );
}
