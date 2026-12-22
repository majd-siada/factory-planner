// Day / Kväll sections per line, with a move-between-shifts control, the allergen order with a
// reorder control, the over-capacity warning and line 5 "Hinkar" at the bottom. Plain component:
// every number comes from the plan response (capacity.ts, allergen-sequence.ts on the server).
import type { PlanItem } from "@/lib/planning";
import type { LineId, LineShifts, ShiftName } from "@/lib/settings-types";
import { PlanView, type PlanViewLabels } from "./plan-view";

export interface ShiftLabels extends PlanViewLabels {
  shDay: string; shEvening: string; shEmpty: string; shMoveToEvening: string; shMoveToDay: string; shOverWarn: string; shPalletsLine: string;
  shAllergenOrder: string; shAllergenChanges: string; shMoveUp: string; shMoveDown: string; shSuggestion: string; shRemove: string; capNotEntered: string; dAssumed: string; palletSizeEdit: string; palletSizeLabel: string;
}

export function ShiftPlan({ shifts, labels: tr, onMove, onReorder, onRemove, badges, busy }: {
  shifts: LineShifts[];
  labels: ShiftLabels;
  onMove?: (item: PlanItem, to: ShiftName) => void;
  onReorder?: (line: LineId, shift: ShiftName, order: string[]) => void;
  onRemove?: (item: PlanItem) => void; // takes back a product that was added from a suggestion
  badges?: Record<string, string[]>;
  busy?: boolean;
}) {
  // Line 5 "Hinkar" always last.
  const sorted = [...shifts].sort((a, b) => a.line - b.line);
  return (
    <div className="lines wide">
      {sorted.map((ls) => {
        const names = new Map<string, string>([...ls.day, ...ls.evening].map((i) => [i.id, i.product]));
        const sections: { shift: ShiftName; title: string; items: PlanItem[] }[] =
          ls.count === 2 || ls.evening.length > 0
            ? [{ shift: "day", title: tr.shDay, items: ls.day }, { shift: "evening", title: tr.shEvening, items: ls.evening }]
            : [{ shift: "day", title: tr.shDay, items: ls.day }];
        return (
          <section key={ls.line} className="card" aria-labelledby={`shifts-${ls.line}`}>
            <h2 id={`shifts-${ls.line}`}>{ls.line} – {tr.lineNames[ls.line]}</h2>
            {ls.line !== 5 && (
              <p className="small muted">
                {ls.palletsPerShift === null || ls.warning === "capacity_not_entered" ? <span className="badge assumed">{tr.capNotEntered}</span> : tr.shPalletsLine.replace("{used}", fmt(ls.usedPallets.day + ls.usedPallets.evening)).replace("{cap}", fmt(ls.capacityPallets ?? (ls.palletsPerShift ?? 0) * ls.count))}
                {ls.explanation && <> · {ls.explanation}</>}
              </p>
            )}
            {(ls.assumedPallets ?? []).length > 0 && (
              <p className="small">
                <span className="badge assumed">{tr.dAssumed}</span> {tr.palletSizeLabel}:{" "}
                {(ls.assumedPallets ?? []).map((id, k) => <span key={id}>{k > 0 && ", "}<a href={`/register#row-${id}`}>{names.get(id) ?? id}<span className="sr-only"> – {tr.palletSizeEdit}</span></a></span>)}
              </p>
            )}
            {(ls.over || ls.warning === "over_capacity") && <div className="alert warn" role="alert">{tr.shOverWarn.replace("{n}", fmt(ls.overBy ?? 0))}</div>}
            {sections.map(({ shift, title, items }) => {
              const order = shift === "day" ? ls.allergenOrder.day : ls.allergenOrder.evening;
              const changes = shift === "day" ? ls.allergenOrder.changes.day : ls.allergenOrder.changes.evening;
              return (
                <div key={shift} className="shift-section">
                  <PlanView
                    lines={[{ line: ls.line as 1 | 2 | 3 | 4, items }]}
                    totalCartons={0}
                    problems={[]}
                    ruleText=""
                    labels={tr}
                    showTotal={false}
                    titleOf={() => (ls.line === 5 ? tr.lineNames[5] : title)}
                    hideTitle={ls.line === 5}
                    badges={badges}
                    rowAction={(ls.count === 2 && onMove) || onRemove ? {
                      header: "",
                      render: (item) => (
                        <>
                          {ls.count === 2 && onMove && (
                            <button type="button" className="secondary small-btn" disabled={busy} onClick={() => onMove(item, shift === "day" ? "evening" : "day")}>
                              {shift === "day" ? tr.shMoveToEvening : tr.shMoveToDay}<span className="sr-only"> {item.product}</span>
                            </button>
                          )}
                          {item.addedFromSuggestion && onRemove && (
                            <button type="button" className="secondary small-btn" disabled={busy} onClick={() => onRemove(item)}>
                              {tr.shRemove}<span className="sr-only"> {item.product}</span>
                            </button>
                          )}
                        </>
                      ),
                    } : undefined}
                  />
                  {order.length > 1 && (
                    <>
                      <h3>{tr.shAllergenOrder} · {title} <span className="muted small">({changes} {tr.shAllergenChanges})</span></h3>
                      <p className="muted small">{ls.allergenOrder.explanation} {tr.shSuggestion}</p>
                      <ol className="order-list">
                        {order.map((id, idx) => (
                          <li key={id}>
                            <span>{names.get(id) ?? id} <span className="muted small">{id}</span></span>
                            {onReorder && (
                              <>
                                <button type="button" className="secondary small-btn" disabled={busy || idx === 0} onClick={() => onReorder(ls.line, shift, swap(order, idx, idx - 1))}>↑<span className="sr-only"> {tr.shMoveUp}: {names.get(id) ?? id}</span></button>
                                <button type="button" className="secondary small-btn" disabled={busy || idx === order.length - 1} onClick={() => onReorder(ls.line, shift, swap(order, idx, idx + 1))}>↓<span className="sr-only"> {tr.shMoveDown}: {names.get(id) ?? id}</span></button>
                              </>
                            )}
                          </li>
                        ))}
                      </ol>
                    </>
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

/** One decimal at most, so the screen never shows 2.3333333333333335. */
export const fmt = (n: number) => String(Math.round(n * 10) / 10);

function swap(list: string[], a: number, b: number): string[] {
  const next = [...list];
  [next[a], next[b]] = [next[b], next[a]];
  return next;
}
