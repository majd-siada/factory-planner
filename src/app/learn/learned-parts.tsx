"use client";
// Small display parts for "Learn from history". They only show what src/lib/learn.ts produced (value, source, evidence, reliability)
// and call acceptValue on a click. No calculation happens here.
import type { Learned } from "@/lib/learn-types";
import type { TrialLabels } from "@/lib/i18n";
import { Chip } from "../components/Chip";
import { fmt } from "../format";

export const fill = (text: string, vars: Record<string, string | number>) => Object.entries(vars).reduce((t, [k, v]) => t.split(`{${k}}`).join(String(v)), text);

/** One learned value: the value, where it comes from, how sure, and one Accept button. */
export function LearnedValue<T extends number | string>({ l, tr, name, fieldLabel, onAccept, show, enter }: {
  l: Learned<T>; tr: TrialLabels; name: string; fieldLabel: string; onAccept: () => void; show?: (v: T) => string;
  /** Shown when there is no suggestion: a way to type the value yourself (link text + action, or plain hint). */
  enter?: { label: string; onClick?: () => void };
}) {
  const ev = l.evidence;
  const shown = l.value === null ? null : show ? show(l.value) : typeof l.value === "number" ? fmt(l.value) : String(l.value);
  const mine = l.source === "user";
  return (
    <div className="lh-cell">
      {shown === null ? <span className="muted">{tr.lhNone}</span> : <strong className="lh-value">{shown}</strong>}
      {shown !== null && (mine
        ? <Chip tone="teal">{tr.lhChipUser}</Chip>
        : <>
            <Chip tone={l.reliable ? "neutral" : "orange"}>{fill(tr.lhChipLearned, { n: ev?.weeks ?? 0 })}</Chip>
            <span className="lh-assumed">{tr.lhAssumed}</span>
          </>)}
      {!mine && ev && (ev.median !== undefined
        ? <span className="lh-evidence muted small">{fill(tr.lhEvidence, { weeks: ev.weeks, min: fmt(ev.min ?? 0), median: fmt(ev.median), max: fmt(ev.max ?? 0) })}</span>
        : <span className="lh-evidence muted small">{fill(tr.lhEvidenceWeeks, { weeks: ev.weeks })}</span>)}
      {!l.reliable && l.reason && <span className="lh-reason small">{tr.lhReasons[l.reason]}</span>}
      {shown === null && enter && (enter.onClick
        ? <button type="button" className="link-button small" onClick={enter.onClick}>{enter.label}</button>
        : <span className="small">{enter.label}</span>)}
      {!mine && shown !== null && (
        <button type="button" className="button secondary small" onClick={onAccept} aria-label={fill(tr.lhAcceptFor, { field: fieldLabel, name })}>{tr.lhAccept}</button>
      )}
    </div>
  );
}
