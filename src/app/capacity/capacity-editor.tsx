"use client";
// Capacity & Shifts: shifts per line, pallets per shift, per-date shift overrides, a summary of the
// current plan (over / spare capacity) and fill suggestions (explicit Add buttons only).
// No calculation here: the summary and the suggestions come from the plan response.
import { useEffect, useState } from "react";
import type { TrialLabels } from "@/lib/i18n";
import { LINE_IDS, type LineId, type LineShifts, type ShiftCount } from "@/lib/settings-types";
import { SettingsIo } from "../settings-io";
import { useSettings } from "../settings-store";
import { AdjustmentsEditor } from "./adjustments-editor";
import { LAST_SHIFTS_KEY } from "../shift-keys";

export function CapacityEditor({ tr, serverShifts }: { tr: TrialLabels; serverShifts?: LineShifts[] }) {
  const [settings, setSettings] = useSettings();
  const [shifts, setShifts] = useState<LineShifts[] | null>(serverShifts ?? null);
  const [planDate, setPlanDate] = useState<string>("");
  const [added, setAdded] = useState<string[]>([]);
  const [newDate, setNewDate] = useState<Partial<Record<LineId, string>>>({});
  const [palletDraft, setPalletDraft] = useState<Partial<Record<LineId, string>>>({});
  const [palletError, setPalletError] = useState<Partial<Record<LineId, boolean>>>({});

  /** Empty = not entered; otherwise a number above 0. A bad value is shown but never saved. */
  function editPallets(id: LineId, raw: string) {
    setPalletDraft((d) => ({ ...d, [id]: raw }));
    if (raw.trim() === "") { setPalletError((e) => ({ ...e, [id]: false })); setLine(id, { palletsPerShift: null }); return; }
    const n = Number(raw.replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) { setPalletError((e) => ({ ...e, [id]: true })); return; }
    setPalletError((e) => ({ ...e, [id]: false }));
    setLine(id, { palletsPerShift: n });
  }

  useEffect(() => {
    if (serverShifts) return;
    try {
      const raw = sessionStorage.getItem(LAST_SHIFTS_KEY);
      if (raw) {
        const last = JSON.parse(raw) as { date: string; shifts: LineShifts[] };
        setShifts(last.shifts);
        setPlanDate(last.date);
      }
    } catch { /* no plan yet */ }
  }, [serverShifts]);

  const setLine = (id: LineId, patch: Partial<(typeof settings.capacity.lines)[LineId]>) =>
    setSettings({ ...settings, capacity: { lines: { ...settings.capacity.lines, [id]: { ...settings.capacity.lines[id], ...patch } } } });

  /** Explicit user action: the suggested product is placed in the day shift of the plan's date (a shift move). */
  function addFill(line: LineId, productId: string) {
    if (!planDate) return;
    const moves = settings.shiftMoves.filter((m) => !(m.date === planDate && m.productId === productId));
    setSettings({ ...settings, shiftMoves: [...moves, { date: planDate, productId, shift: "day" }] });
    setAdded((a) => [...a, `${line}:${productId}`]);
  }

  return (
    <>
      <h1>{tr.capTitle}</h1>
      <p className="muted">{tr.capIntro}</p>
      <p className="muted small">{tr.setSavedLocal}</p>
      <SettingsIo tr={tr} />

      <div className="lines wide">
        {LINE_IDS.map((id) => {
          const cap = settings.capacity.lines[id];
          const sum = shifts?.find((s) => s.line === id);
          const overrides = Object.entries(cap.shiftOverrides).sort(([a], [b]) => a.localeCompare(b));
          return (
            <section key={id} className="card" aria-labelledby={`cap-${id}`}>
              <h2 id={`cap-${id}`}>{tr.line} {id} – {tr.lineNames[id]}</h2>
              {id === 5 ? <p className="muted">{tr.capNoLimit}</p> : (
                <>
                  <div className="cap-fields">
                    <label>
                      {tr.capShifts}
                      <select value={cap.shifts} onChange={(e) => setLine(id, { shifts: Number(e.target.value) as ShiftCount })}>
                        {[1, 2].map((n) => <option key={n} value={n}>{tr.capShiftOptions[n]}</option>)}
                      </select>
                    </label>
                    <label>
                      {tr.capPallets}
                      <input
                        type="number" min="1" step="any" inputMode="decimal"
                        value={palletDraft[id] ?? cap.palletsPerShift ?? ""}
                        placeholder={tr.capEnter}
                        aria-invalid={palletError[id] ? true : undefined}
                        aria-describedby={palletError[id] ? `cap-${id}-err` : cap.palletsPerShift === null ? `cap-${id}-hint` : undefined}
                        onChange={(e) => editPallets(id, e.target.value)}
                        onBlur={() => setPalletDraft((d) => (palletError[id] ? d : { ...d, [id]: undefined }))}
                      />
                    </label>
                  </div>
                  {palletError[id] && <p id={`cap-${id}-err`} className="cell-msg" role="alert">{tr.capPalletsInvalid}</p>}
                  {cap.palletsPerShift === null && !palletError[id] && <p id={`cap-${id}-hint`} className="badge assumed">{tr.capNotEntered}</p>}

                  <h3>{tr.capOverrides}</h3>
                  <ul className="plain-list small">
                    {overrides.map(([date, count]) => (
                      <li key={date}>
                        {date}: {tr.capShiftOptions[count]}{" "}
                        <button type="button" className="secondary" onClick={() => { const { [date]: _gone, ...rest } = cap.shiftOverrides; void _gone; setLine(id, { shiftOverrides: rest }); }}>
                          {tr.capOverrideRemove}<span className="sr-only"> {date}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="cap-fields">
                    <label>
                      {tr.kpiDate}
                      <input type="date" value={newDate[id] ?? ""} onChange={(e) => setNewDate({ ...newDate, [id]: e.target.value })} />
                    </label>
                    <button
                      type="button" className="secondary"
                      disabled={!newDate[id]}
                      onClick={() => { const d = newDate[id]!; setLine(id, { shiftOverrides: { ...cap.shiftOverrides, [d]: cap.shifts === 1 ? 2 : 1 } }); setNewDate({ ...newDate, [id]: "" }); }}
                    >{tr.capOverrideAdd}</button>
                  </div>
                  {overrides.length > 0 && (
                    <div className="small">
                      {overrides.map(([date, count]) => (
                        <label key={date} className="inline-label">
                          {date}
                          <select value={count} onChange={(e) => setLine(id, { shiftOverrides: { ...cap.shiftOverrides, [date]: Number(e.target.value) as ShiftCount } })}>
                            {[1, 2].map((n) => <option key={n} value={n}>{tr.capShiftOptions[n]}</option>)}
                          </select>
                        </label>
                      ))}
                    </div>
                  )}

                  {sum && (
                    <div className={`alert ${sum.over ? "warn" : "ok"}`} role="status">
                      <h3>{tr.capSummary}</h3>
                      <p className="small">
                        {tr.capDay}: {sum.usedPallets.day} · {tr.capEvening}: {sum.usedPallets.evening} · {tr.capSpare}: {sum.spare}
                        {sum.over && <> · <strong>{tr.capOver}</strong></>}
                      </p>
                      {sum.explanation && <p className="small">{sum.explanation}</p>}
                    </div>
                  )}
                  {sum && sum.fillSuggestions.length > 0 && (
                    <>
                      <h3>{tr.capFill}</h3>
                      <p className="muted small">{tr.capFillHelp}</p>
                      <ul className="plain-list">
                        {sum.fillSuggestions.map((p) => {
                          const done = added.includes(`${id}:${p.id}`);
                          return (
                            <li key={p.id}>
                              {p.product} <span className="muted small">{p.id}</span> – {p.quantity ?? p.cartons}
                              {p.palletSize !== undefined && <> · <a href={`/register#row-${p.id}`}>{tr.palletSizeLabel}: {p.palletSize}</a>{p.assumed && <> <span className="badge assumed">{tr.dAssumed}</span></>}</>}
                              <p className="small muted">{p.explanation}</p>
                              <button type="button" disabled={done} onClick={() => addFill(id, p.id)}>{done ? tr.capFillAdded : tr.capFillAdd}</button>
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  )}
                </>
              )}
            </section>
          );
        })}
      </div>
      {!shifts && <p className="muted">{tr.capNoPlan}</p>}

      <AdjustmentsEditor tr={tr} />
    </>
  );
}
