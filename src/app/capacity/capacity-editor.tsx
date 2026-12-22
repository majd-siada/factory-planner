"use client";
// Capacity & Shifts: KPI tiles, load per line and shift (utilisation bars), the capacity settings
// (shifts, pallets per shift, per-date overrides), fill suggestions (explicit Add only) and the
// forecast adjustments. Figures come from the plan response; the tiles only add up its numbers.
import Link from "next/link";
import { useState } from "react";
import type { Lang, TrialLabels } from "@/lib/i18n";
import { isoWeek, factoryNow } from "@/lib/dates";
import { sanitizeSettings } from "@/lib/settings-validation";
import { LINE_IDS, type LineId, type LineShifts, type ShiftCount } from "@/lib/settings-types";
import { Chip } from "../components/Chip";
import { InfoNote } from "../components/InfoNote";
import { KpiTile } from "../components/KpiTile";
import { PageHeader } from "../components/PageHeader";
import { ScrollRegion } from "../components/ScrollRegion";
import { SideCard } from "../components/SideCard";
import { IconAlert, IconBox, IconCapacity, IconCheck } from "../components/icons";
import { usePlanSource } from "../plan-session";
import { SettingsIo } from "../settings-io";
import { useSettings } from "../settings-store";
import { fmt } from "../format";
import { LearnChanged } from "../learn/learn-changed";
import { LearnedCapacity } from "../learn/learned-capacity";
import { AdjustmentsEditor } from "./adjustments-editor";

export function CapacityEditor({ tr, lang, trial, date, hasRun = true }: { tr: TrialLabels; lang: Lang; trial: boolean; date?: string; hasRun?: boolean }) {
  const [settings, setSettings] = useSettings();
  const src = usePlanSource({ trial, lang, date, tr, enabled: hasRun });
  const { plan } = src;
  const planDate = plan?.date ?? date ?? "";
  const shifts: LineShifts[] = [...(plan?.shifts ?? [])].sort((a, b) => a.line - b.line);
  const [newDate, setNewDate] = useState<Partial<Record<LineId, string>>>({});
  const [palletDraft, setPalletDraft] = useState<Partial<Record<LineId, string>>>({});
  const [palletError, setPalletError] = useState<Partial<Record<LineId, boolean>>>({});

  const setLine = (id: LineId, patch: Partial<(typeof settings.capacity.lines)[LineId]>) =>
    setSettings({ ...settings, capacity: { lines: { ...settings.capacity.lines, [id]: { ...settings.capacity.lines[id], ...patch } } } });

  /** Empty = not entered; otherwise a number above 0 within the server's rules. A bad value is shown but never saved. */
  function editPallets(id: LineId, raw: string) {
    setPalletDraft((d) => ({ ...d, [id]: raw }));
    if (raw.trim() === "") { setPalletError((e) => ({ ...e, [id]: false })); setLine(id, { palletsPerShift: null }); return; }
    const n = Number(raw.replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) { setPalletError((e) => ({ ...e, [id]: true })); return; }
    const probe = { ...settings, capacity: { lines: { ...settings.capacity.lines, [id]: { ...settings.capacity.lines[id], palletsPerShift: n } } } };
    if (sanitizeSettings(probe).errors.length > 0) { setPalletError((e) => ({ ...e, [id]: true })); return; }
    setPalletError((e) => ({ ...e, [id]: false }));
    setLine(id, { palletsPerShift: n });
  }

  /** Explicit user action: the suggested product goes into the day shift of the plan's date (a shift move). */
  function addFill(productId: string) {
    if (!planDate) return;
    setSettings({ ...settings, shiftMoves: [...settings.shiftMoves.filter((m) => !(m.date === planDate && m.productId === productId)), { date: planDate, productId, shift: "day" }] });
  }

  const limited = shifts.filter((s) => s.capacityPallets);
  const planned = shifts.reduce((a, s) => a + s.usedPallets.day + s.usedPallets.evening, 0);
  const rated = limited.reduce((a, s) => a + (s.capacityPallets ?? 0), 0);
  const open = shifts.reduce((a, s) => a + s.spare, 0);
  const overload = shifts.reduce((a, s) => a + (s.overBy ?? 0), 0);
  const fills = shifts.flatMap((s) => s.fillSuggestions.map((p) => ({ line: s.line, p })));
  const overLines = shifts.filter((s) => s.over || s.warning === "over_capacity");
  const notEntered = shifts.filter((s) => s.warning === "capacity_not_entered" || s.palletsPerShift === null);
  const dateLabel = planDate ? new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "sv-SE", { weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${planDate}T00:00:00Z`)) : "";
  const lineName = (l: number) => `${tr.line} ${l} – ${tr.lineNames[l]}`;

  const rows = shifts.flatMap((s) => {
    const two = s.count === 2 || s.evening.length > 0;
    const per = s.palletsPerShift;
    const mk = (shift: "day" | "evening") => ({ s, shift, used: s.usedPallets[shift], cap: per, over: per !== null && s.usedPallets[shift] > per });
    return two ? [mk("day"), mk("evening")] : [mk("day")];
  });

  return (
    <>
      <PageHeader
        eyebrow={`${tr.shellEyebrow} / ${tr.weekWord} ${plan?.week ?? isoWeek(factoryNow().date)}`}
        title={tr.capHeading}
        subtitle={tr.capSubtitle2}
        status={plan ? <Chip tone={overLines.length ? "orange" : hasRun ? "green" : "neutral"} dot>{dateLabel} · {overLines.length ? tr.capOver : hasRun ? tr.statusPlanned : tr.statusDraft}</Chip> : <Chip dot>{tr.statusNone}</Chip>}
      />
      {src.error && <div className="alert error" role="alert">{src.error.message}</div>}

      <div className="kpi-row">
        <KpiTile icon={<IconBox />} label={tr.capKpiPlanned} value={fmt(planned)} unit={tr.capPalletsUnit} caption={tr.capCapShifts.replace("{n}", String(rows.length))} />
        <KpiTile icon={<IconCapacity />} label={tr.capKpiRated} value={rated ? fmt(rated) : "–"} unit={rated ? tr.capPalletsUnit : undefined} caption={rated ? tr.capCapLines.replace("{n}", String(limited.length)) : tr.capNotEntered} />
        <KpiTile icon={<IconCheck />} label={tr.capKpiOpen} value={fmt(open)} unit={tr.capPalletsUnit} tone="healthy" caption={tr.capCapOpen} />
        <KpiTile icon={<IconAlert />} label={tr.capKpiOverload} value={fmt(overload)} unit={tr.capPalletsUnit} tone={overload > 0 ? "risk" : "neutral"} caption={overload > 0 && overLines[0] ? tr.capCapOver.replace("{line}", tr.lineNames[overLines[0].line]) : undefined} />
      </div>

      <div className="split">
        <div className="split-main">
          <section className="card" aria-labelledby="cap-load">
            <h2 id="cap-load">{tr.capTableTitle}</h2>
            <p className="muted small">{tr.capTableSub}</p>
            {!plan ? <div><p className="muted">{tr.capNoPlanNote}</p>{src.empty && <Link href="/workbook" className="btn">{tr.navWorkbook}</Link>}</div> : (
              <ScrollRegion label={tr.capTableTitle} suffix={tr.scrollTable}>
                <table className="dt">
                  <caption className="sr-only">{tr.capTableTitle}</caption>
                  <thead><tr><th scope="col">{tr.capColLine}</th><th scope="col">{tr.capColShift}</th><th scope="col" className="num">{tr.capColPlanned}</th><th scope="col" className="num">{tr.capColCapacity}</th><th scope="col">{tr.capColUtil}</th><th scope="col">{tr.capColStatus}</th></tr></thead>
                  <tbody>
                    {rows.map(({ s, shift, used, cap, over }) => {
                      const pct = cap ? Math.min(100, (used / cap) * 100) : 0;
                      return (
                        <tr key={`${s.line}-${shift}`} className={over ? "over-row" : undefined}>
                          <th scope="row">{lineName(s.line)}</th>
                          <td>{shift === "day" ? tr.capDay : tr.capEvening}</td>
                          <td className="num plain">{fmt(used)}<span className="muted small block">{s.usedCartons ? `${s.usedCartons[shift]} ${tr.cartons.toLowerCase()}` : ""}</span></td>
                          <td className="num plain">{cap === null ? "–" : fmt(cap)}</td>
                          <td style={{ minWidth: 150 }}>{cap ? <div className="util"><div className={`bar${over ? " over" : ""}`} aria-hidden="true"><span style={{ width: `${pct}%` }} /></div><span className={`util-pct${over ? " over" : ""}`}>{Math.round((used / cap) * 100)}%</span></div> : <span className="muted small">{tr.capNotEntered}</span>}</td>
                          <td>{cap === null ? <Chip>{tr.capNotEntered}</Chip> : over ? <Chip tone="orange">{tr.capOverChip.replace("{n}", fmt(used - cap))}</Chip> : <Chip tone="green">{tr.capSpareChip.replace("{n}", fmt(cap - used))}</Chip>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </ScrollRegion>
            )}
            {plan && <p className="table-foot small muted">{(plan.adjustmentsApplied?.length ?? 0) > 0 ? tr.capFootAdj.replace("{n}", String(plan.adjustmentsApplied?.length)) : tr.capFootNoAdj}</p>}
          </section>

          <section className="card" aria-labelledby="cap-settings">
            <div className="panel-title"><h2 id="cap-settings">{tr.capSettingsTitle}</h2></div>
            <p className="muted small">{tr.capIntro} {tr.setSavedLocal}</p>
            <SettingsIo tr={tr} />
            <ScrollRegion label={tr.capSettingsTitle} suffix={tr.scrollTable}>
              <table className="dt">
                <caption className="sr-only">{tr.capSettingsTitle}</caption>
                <thead><tr><th scope="col">{tr.capColLine}</th><th scope="col">{tr.capShifts}</th><th scope="col">{tr.capPallets}</th><th scope="col">{tr.capOverrides}</th></tr></thead>
                <tbody>
                  {LINE_IDS.map((id) => {
                    const cap = settings.capacity.lines[id];
                    const overrides = Object.entries(cap.shiftOverrides).sort(([a], [b]) => a.localeCompare(b));
                    return (
                      <tr key={id}>
                        <th scope="row">{lineName(id)}</th>
                        <td>
                          <select aria-label={`${tr.capShifts}: ${lineName(id)}`} value={cap.shifts} onChange={(e) => setLine(id, { shifts: Number(e.target.value) as ShiftCount })}>
                            {[1, 2].map((n) => <option key={n} value={n}>{tr.capShiftOptions[n]}</option>)}
                          </select>
                        </td>
                        <td>
                          <input
                            type="number" min="1" step="any" inputMode="decimal" aria-label={`${tr.capPallets}: ${lineName(id)}`}
                            value={palletDraft[id] ?? cap.palletsPerShift ?? ""} placeholder={tr.capEnter}
                            aria-invalid={palletError[id] ? true : undefined} aria-describedby={palletError[id] ? `cap-${id}-err` : undefined}
                            onChange={(e) => editPallets(id, e.target.value)}
                            onBlur={() => setPalletDraft((d) => (palletError[id] ? d : { ...d, [id]: undefined }))}
                          />
                          {palletError[id] && <p id={`cap-${id}-err`} className="cell-msg" role="alert">{tr.capPalletsInvalid}</p>}
                          {cap.palletsPerShift === null && !palletError[id] && <p className="muted small">{tr.capNotEntered}</p>}
                        </td>
                        <td>
                          <ul className="plain-list small">
                            {overrides.map(([d, count]) => (
                              <li key={d}>
                                <label className="inline-label">{d}
                                  <select value={count} onChange={(e) => setLine(id, { shiftOverrides: { ...cap.shiftOverrides, [d]: Number(e.target.value) as ShiftCount } })}>
                                    {[1, 2].map((n) => <option key={n} value={n}>{tr.capShiftOptions[n]}</option>)}
                                  </select>
                                </label>
                                <button type="button" className="secondary small-btn" onClick={() => { const { [d]: _gone, ...rest } = cap.shiftOverrides; void _gone; setLine(id, { shiftOverrides: rest }); }}>{tr.capOverrideRemove}<span className="sr-only"> {d}</span></button>
                              </li>
                            ))}
                          </ul>
                          <div className="cap-fields">
                            <input type="date" aria-label={`${tr.capOverrides}: ${lineName(id)}`} value={newDate[id] ?? ""} onChange={(e) => setNewDate({ ...newDate, [id]: e.target.value })} />
                            <button type="button" className="secondary small-btn" disabled={!newDate[id]} onClick={() => { const d = newDate[id]!; setLine(id, { shiftOverrides: { ...cap.shiftOverrides, [d]: cap.shifts === 1 ? 2 : 1 } }); setNewDate({ ...newDate, [id]: "" }); }}>{tr.capOverrideAdd}</button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ScrollRegion>
          </section>

          <section className="card" id="fill" aria-labelledby="cap-fill">
            <h2 id="cap-fill">{tr.capFill}</h2>
            <p className="muted small">{tr.capFillHelp}</p>
            {fills.length === 0 ? <p className="muted">{tr.capFillNone}</p> : (
              <ul className="plain-list">
                {fills.map(({ line, p }) => {
                  const done = settings.shiftMoves.some((m) => m.date === planDate && m.productId === p.id);
                  return (
                    <li key={`${line}-${p.id}`}>
                      <strong>{p.product}</strong> <span className="muted small">{p.id}</span> – {p.quantity ?? p.cartons} {tr.cartons.toLowerCase()} <Chip tone="green">{lineName(line)}</Chip>
                      {p.palletSize !== undefined && <> · <Link href={`/register#row-${p.id}`}>{tr.palletSizeLabel}: {p.palletSize}</Link>{p.assumed && <> <span className="badge assumed">{tr.dAssumed}</span></>}</>}
                      <p className="small muted">{p.explanation}</p>
                      <button type="button" disabled={done} onClick={() => addFill(p.id)}>{done ? tr.capFillAdded : tr.capFillAdd}</button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <AdjustmentsEditor tr={tr} />
        </div>

        <aside className="split-side" aria-label={tr.capActionNeeded}>
          <SideCard eyebrow={tr.capActionNeeded} tone={overLines.length || notEntered.length ? "warn" : "ok"} chip>
            {overLines.length === 0 && notEntered.length === 0 ? <p>{tr.capActionNone}</p> : (
              <>
                {overLines.slice(0, 1).map((s) => (
                  <div key={`o${s.line}`}>
                    <h2>{tr.capActionTitle.replace("{line}", tr.lineNames[s.line]).replace("{shift}", tr.capDay)}</h2>
                    <p>{tr.capActionBody.replace("{n}", fmt(s.overBy ?? 0))}</p>
                  </div>
                ))}
                {overLines.slice(1).map((s) => <p key={`o${s.line}`}>{tr.capActionOver.replace("{line}", lineName(s.line)).replace("{n}", fmt(s.overBy ?? 0))}</p>)}
                {notEntered.length > 0 && <ul>{notEntered.map((s) => <li key={`n${s.line}`}>{tr.capActionEnter.replace("{line}", lineName(s.line))}</li>)}</ul>}
                <Link href="/lines" className="arrow-link">{tr.capActionReview} →</Link>
              </>
            )}
          </SideCard>
          <SideCard eyebrow={tr.capOptionalRun} chip>
            {fills[0] ? (
              <>
                <h2>{tr.lineNames[fills[0].line]} · {tr.capDay}</h2>
                <p>{fills[0].p.explanation ?? tr.capOptionalRunText.replace("{n}", String(fills.length))}</p>
                <a href="#fill" className="arrow-link">{tr.capOptionalReview} →</a>
              </>
            ) : <p>{tr.capOptionalRunNone}</p>}
          </SideCard>
          <p className="note-pill">{tr.capNeverAuto}</p>
        </aside>
      </div>
      {trial && <><LearnChanged tr={tr} link="register" /><LearnedCapacity tr={tr} lang={lang} /></>}
      <InfoNote>{tr.footCartons}</InfoNote>
    </>
  );
}
