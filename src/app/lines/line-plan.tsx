"use client";
// Production lines: tabs per line, Day / Kväll switch, grouped table, "Why N cartons?" panel and the
// shift capacity card. Every figure is the engine's (plan response); nothing is calculated here
// except the shift footer sum.
import Link from "next/link";
import { useMemo, useState } from "react";
import type { TrialLabels } from "@/lib/i18n";
import type { PlanItem } from "@/lib/planning";
import type { LineShifts, ShiftName } from "@/lib/settings-types";
import { Chip } from "../components/Chip";
import { DataTable, GroupRow } from "../components/DataTable";
import { ExplainPanel, type ExplainLine } from "../components/ExplainPanel";
import type { BuildExplanation } from "@/lib/stock-build-types";
import { SegmentedSwitch } from "../components/SegmentedSwitch";
import { SideCard } from "../components/SideCard";
import { Tabs } from "../components/Tabs";
import { IconChevron } from "../components/icons";
import { fmt } from "../format";
import { sanitizeSettings } from "@/lib/settings-validation";
import { IconEdit } from "../components/icons";
import { useSettings } from "../settings-store";
import type { PlanSource } from "../plan-session";

const key = (i: PlanItem) => i.id;

export function LinePlan({ tr, src, date, embedded = false }: { tr: TrialLabels; src: PlanSource; date?: string; embedded?: boolean }) {
  const [settings, setSettings] = useSettings();
  const [line, setLine] = useState<number>(1);
  const [shift, setShift] = useState<ShiftName>("day");
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [fpError, setFpError] = useState(false);
  const { plan } = src;
  const planDate = plan?.date ?? date ?? "";

  const shifts = useMemo(() => [...(plan?.shifts ?? [])].sort((a, b) => a.line - b.line), [plan]);
  const ls: LineShifts | undefined = shifts.find((s) => s.line === line) ?? shifts[0];
  const twoShifts = !!ls && (ls.count === 2 || ls.evening.length > 0);
  const activeShift: ShiftName = twoShifts ? shift : "day";
  const items: PlanItem[] = ls ? (activeShift === "day" ? ls.day : ls.evening) : [];
  const item = items.find((i) => i.id === selected) ?? null;
  const groupChoice = plan?.groups?.find((g) => g.line === ls?.line);
  const order = ls ? (activeShift === "day" ? ls.allergenOrder.day : ls.allergenOrder.evening) : [];
  const changes = ls ? (activeShift === "day" ? ls.allergenOrder.changes.day : ls.allergenOrder.changes.evening) : 0;

  // Group header rows: one block per production group (first appearance order); inside a group the engine's allergen order is kept.
  const groupMap = new Map<string, PlanItem[]>();
  for (const i of items) {
    const name = i.info?.group ?? "–";
    groupMap.set(name, [...(groupMap.get(name) ?? []), i]);
  }
  const groups = [...groupMap].map(([name, rows]) => ({ name, rows }));

  function move(i: PlanItem, to: ShiftName) {
    setSettings({ ...settings, shiftMoves: [...settings.shiftMoves.filter((m) => !(m.date === planDate && m.productId === i.id)), { date: planDate, productId: i.id, shift: to }] });
  }
  function remove(i: PlanItem) {
    setSettings({ ...settings, shiftMoves: settings.shiftMoves.filter((m) => !(m.date === planDate && m.productId === i.id)) });
  }
  function reorder(id: string, delta: number) {
    if (!ls) return;
    const idx = order.indexOf(id);
    const to = idx + delta;
    if (idx < 0 || to < 0 || to >= order.length) return;
    const next = [...order];
    [next[idx], next[to]] = [next[to], next[idx]];
    setSettings({ ...settings, allergenOrderOverrides: [...settings.allergenOrderOverrides.filter((o) => !(o.date === planDate && o.line === ls.line && o.shift === activeShift)), { date: planDate, line: ls.line, shift: activeShift, order: next }] });
  }
  function sequence() {
    if (!ls) return;
    setSettings({ ...settings, allergenOrderOverrides: settings.allergenOrderOverrides.filter((o) => !(o.date === planDate && o.line === ls.line && o.shift === activeShift)) });
    setNote(tr.lnSequenceDone);
  }

  function startEdit(i: PlanItem) {
    setSelected(i.id);
    setEditingId(i.id);
    setDraft(i.overridden ? String(i.quantity ?? i.cartons) : "");
    setFpError(false);
  }
  /** Save the planner's final quantity; an empty value removes the override. Same rules as the server (sanitizeSettings). */
  function saveEdit(i: PlanItem) {
    const text = draft.trim();
    const others = (settings.finalQuantities ?? []).filter((f) => !(f.date === planDate && f.productId === i.id));
    if (text === "") { setSettings({ ...settings, finalQuantities: others }); setEditingId(null); return; }
    const n = /^\d+$/.test(text) ? Number(text) : NaN;
    const next = { ...settings, finalQuantities: [...others, { date: planDate, productId: i.id, quantity: n }] };
    if (!Number.isInteger(n) || sanitizeSettings(next).errors.length > 0) { setFpError(true); return; }
    setSettings(next);
    setEditingId(null);
  }
  function resetEdit(i: PlanItem) {
    setSettings({ ...settings, finalQuantities: (settings.finalQuantities ?? []).filter((f) => !(f.date === planDate && f.productId === i.id)) });
    setEditingId(null);
  }

  const total = items.reduce((a, i) => a + (i.quantity ?? i.cartons), 0);
  const names = new Map(items.map((i) => [i.id, i.product]));

  return (
    <>
      {src.error && <div className="alert error" role="alert">{src.error.message}</div>}
      {!plan ? (
        <section className="card"><p className="muted">{tr.lnNoPlan}</p><Link href="/workbook" className="btn">{tr.navWorkbook}</Link></section>
      ) : (
        <div className="split">
          <div className="split-main">
            <Tabs
              tabs={shifts.map((s) => ({ id: String(s.line), label: tr.lineNames[s.line] }))}
              active={String(ls?.line ?? line)} onChange={(id) => { setLine(Number(id)); setSelected(null); setShift("day"); }} label={tr.lnTabs} idPrefix="line"
            >
              <div className="toolbar">
                {twoShifts && <SegmentedSwitch name="shift" label={tr.lnShiftSwitch} value={activeShift} onChange={(v) => { setShift(v as ShiftName); setSelected(null); }} options={[{ id: "day", label: tr.shDay }, { id: "evening", label: tr.shEvening }]} />}
                {groupChoice?.chosen && <Chip tone="teal">{tr.lnSetup.replace("{group}", groupChoice.chosen)}</Chip>}
                {order.length > 1 && <Chip tone="neutral">{tr.lnAllergenChanges.replace("{n}", String(changes))}</Chip>}
                {groupChoice && groupChoice.candidates.length > 0 && (
                  <label className="inline-label small">
                    {tr.lnGroupLabel}
                    <select value={groupChoice.overridden ? groupChoice.chosen ?? "" : ""} disabled={src.busy} onChange={(e) => void src.replan({ [`groupOverride${groupChoice.line}`]: e.target.value })}>
                      <option value="">{tr.groupAuto}</option>
                      {groupChoice.candidates.map((c) => <option key={c.group} value={c.group}>{c.group}</option>)}
                    </select>
                  </label>
                )}
                {items.length > 0 && <button type="button" className="secondary small-btn" disabled={src.busy} onClick={() => startEdit(items.find((x) => x.id === selected) ?? items[0])}><IconEdit size={14} />{tr.fpEdit}</button>}
                {order.length > 1 && <button type="button" className="secondary small-btn" disabled={src.busy} onClick={sequence}>{tr.lnSequence}</button>}
              </div>
              {note && <p className="muted small" role="status">{note}</p>}
              {ls && (ls.over || ls.warning === "over_capacity") && <div className="alert warn" role="alert">{tr.shOverWarn.replace("{n}", fmt(ls.overBy ?? 0))}</div>}

              {items.length === 0 ? <p className="muted">{tr.lnNoItems}</p> : (
                <DataTable suffix={tr.scrollTable} caption={`${tr.lineNames[ls!.line]} – ${activeShift === "day" ? tr.shDay : tr.shEvening}`}>
                  <thead>
                    <tr>
                      <th scope="col">{tr.lnColProduct}</th>
                      <th scope="col" className="num">{tr.lnColAvailable}</th>
                      <th scope="col" className="num">{tr.lnColDemand}</th>
                      <th scope="col" className="num">{tr.lnColSuggested}</th>
                      <th scope="col" className="num">{tr.lnColFinal}</th>
                      <th scope="col">{tr.lnColDecision}</th>
                      <th scope="col"><span className="sr-only">{tr.lnDetails}</span></th>
                    </tr>
                  </thead>
                  {groups.map((g) => (
                    <tbody key={g.name}>
                      <GroupRow colSpan={7} name={g.name === "–" ? tr.lnNoGroup : g.name} count={(g.rows.length === 1 ? tr.lnProduct : tr.lnProducts).replace("{n}", String(g.rows.length))} />
                      {g.rows.map((i) => (
                        <tr key={key(i)} className={selected === i.id ? "selected" : undefined}>
                          <th scope="row">
                            <button type="button" className="linklike" onClick={() => setSelected(i.id)} aria-pressed={selected === i.id}>{i.product}</button>
                            <span className="muted small block">{i.id}</span>
                            {(i.adjustments ?? []).map((b) => <span key={b} className="badge adjustment">{b}</span>)}
                          </th>
                          <td className={`num plain${(i.available ?? 0) < 0 ? " negative" : ""}`}>{fmt(i.available ?? i.stock)}{(i.available ?? 0) < 0 && <span className="sr-only"> ({tr.pvNegative})</span>}</td>
                          <td className="num plain">{fmt(i.forecast ?? i.orders)}</td>
                          <td className="num plain">{fmt(i.suggested ?? i.rounded ?? i.cartons)}</td>
                          <td className="num final-cell">
                            {editingId === i.id ? (
                              <div className="final-edit">
                                <input
                                  type="text" inputMode="numeric" autoFocus value={draft}
                                  aria-label={tr.fpLabel.replace("{product}", i.product)} aria-invalid={fpError ? true : undefined} aria-describedby={`fp-hint-${i.id}`}
                                  onChange={(e) => { setDraft(e.target.value); setFpError(false); }}
                                  onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setEditingId(null); } else if (e.key === "Enter") { e.preventDefault(); saveEdit(i); } }}
                                />
                                <span className="final-actions">
                                  <button type="button" className="small-btn" onClick={() => saveEdit(i)}>{tr.fpSave}</button>
                                  <button type="button" className="secondary small-btn" onClick={() => resetEdit(i)}>{tr.fpReset}</button>
                                  <button type="button" className="secondary small-btn" onClick={() => setEditingId(null)}>{tr.fpCancel}</button>
                                </span>
                                <span id={`fp-hint-${i.id}`} className={fpError ? "cell-msg" : "muted small"} role={fpError ? "alert" : undefined}>{fpError ? tr.fpInvalid : tr.fpHint}</span>
                              </div>
                            ) : fmt(i.quantity ?? i.cartons)}
                          </td>
                          <td className="decision">
                            {i.overridden ? <><Chip tone="neutral">{tr.fpChanged}</Chip> {i.difference !== undefined && <span className="small muted">{tr.fpDifference.replace("{n}", `${i.difference > 0 ? "+" : ""}${i.difference}`)}</span>}</> : i.addedFromSuggestion ? <Chip tone="neutral">{tr.lnDecAdded}</Chip> : (i.quantity ?? i.cartons) === 0 ? <Chip tone="neutral">{tr.lnDecCovered}</Chip> : i.assumed ? <Chip tone="orange" title={tr.dAssumedHelp}>{tr.lnDecReview}</Chip> : <Chip tone="green">{tr.lnDecSuggested}</Chip>}
                            {i.build && <> <Chip tone="teal">{i.build.type === "stock" ? tr.sbTypeStock : tr.sbTypeOrder}</Chip>{i.build.type === "stock" && <span className="small muted"> {tr.sbRowBuild.replace("{n}", String(i.build.orderDays.length)).replace("{est}", fmt(i.build.estimated))}</span>}</>}
                            {twoShifts && <button type="button" className="secondary small-btn" disabled={src.busy} onClick={() => move(i, activeShift === "day" ? "evening" : "day")}>{activeShift === "day" ? tr.shMoveToEvening : tr.shMoveToDay}<span className="sr-only"> {i.product}</span></button>}
                            <button type="button" className="secondary small-btn" disabled={src.busy} onClick={() => startEdit(i)}>{tr.fpEdit}<span className="sr-only"> {i.product}</span></button>
                            {i.addedFromSuggestion && <button type="button" className="secondary small-btn" disabled={src.busy} onClick={() => remove(i)}>{tr.shRemove}<span className="sr-only"> {i.product}</span></button>}
                          </td>
                          <td><button type="button" className="icon-btn" onClick={() => setSelected(i.id)} aria-label={`${tr.lnDetails}: ${i.product}`}><IconChevron /></button></td>
                        </tr>
                      ))}
                    </tbody>
                  ))}
                  <tfoot><tr><th scope="row" colSpan={4}>{tr.lnShiftTotal}</th><td className="num">{fmt(total)}</td><td colSpan={2}>{tr.cartons.toLowerCase()}</td></tr></tfoot>
                </DataTable>
              )}

              {order.length > 1 && (
                <details className="card">
                  <summary><strong>{tr.shAllergenOrder}</strong> <span className="muted small">({tr.lnAllergenChanges.replace("{n}", String(changes))})</span></summary>
                  <p className="muted small">{ls?.allergenOrder.explanation} {tr.shSuggestion}</p>
                  <ol className="order-list">
                    {order.map((id, idx) => (
                      <li key={id}>
                        <span>{names.get(id) ?? id} <span className="muted small">{id}</span></span>
                        <button type="button" className="secondary small-btn" disabled={src.busy || idx === 0} onClick={() => reorder(id, -1)}>↑<span className="sr-only"> {tr.shMoveUp}: {names.get(id) ?? id}</span></button>
                        <button type="button" className="secondary small-btn" disabled={src.busy || idx === order.length - 1} onClick={() => reorder(id, 1)}>↓<span className="sr-only"> {tr.shMoveDown}: {names.get(id) ?? id}</span></button>
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </Tabs>
          </div>

          <aside className="split-side" aria-label={tr.lnWhyNone}>
            {item ? (
              <ExplainPanel
                title={tr.lnWhy.replace("{n}", fmt(item.quantity ?? item.cartons))}
                lines={item.build ? buildLines(item.build, tr) : [
                  { label: tr.lnOnHand, value: fmt(item.stock) },
                  ...(item.reserve !== undefined ? [{ label: tr.lnReserve, value: fmt(item.reserve), sign: "−" as const }] : []),
                  ...(item.incoming ? [{ label: tr.lnIncoming, value: fmt(item.incoming), sign: "+" as const }] : []),
                  ...(item.position !== undefined ? [{ label: tr.lnPosition, value: fmt(item.position), sign: "=" as const }] : []),
                  ...(item.forecastConfirmed !== undefined ? [{ label: tr.lnConfirmed, value: fmt(item.forecastConfirmed) }] : []),
                  ...(item.forecastEstimated ? [{ label: tr.lnEstimated, value: fmt(item.forecastEstimated), sign: "+" as const }] : []),
                  ...(item.forecast !== undefined ? [{ label: tr.lnForecast, value: fmt(item.forecast), sign: item.forecastConfirmed !== undefined ? ("=" as const) : undefined }] : []),
                  ...(item.safety !== undefined ? [{ label: tr.lnSafety, value: fmt(item.safety), sign: "+" as const }] : []),
                  ...(item.target !== undefined ? [{ label: tr.lnTarget, value: fmt(item.target), sign: "=" as const }] : []),
                  ...(item.netRequirement !== undefined ? [{ label: tr.lnNeeded, value: fmt(item.netRequirement) }] : []),
                  ...(item.rounded !== undefined ? [{ label: tr.lnRounded, value: `${fmt(item.rounded)}${item.pallets !== undefined && item.palletSize ? ` (${item.pallets} × ${item.palletSize})` : ""}`, sign: "=" as const }] : []),
                ]}
                summary={item.build ? buildSummary(item.build, tr) : item.explanation}
                finalSay={tr.lnFinalSay}
                action={<button type="button" className="secondary" onClick={() => startEdit(item)}><IconEdit />{tr.fpEdit}</button>}
              />
            ) : (
              <SideCard title={tr.lnWhyNone}><p className="muted">{tr.lnSelectRow}</p></SideCard>
            )}
            {ls && ls.line !== 5 && (
              <SideCard title={tr.lnShiftCapacity}>
                {ls.capacityPallets ? (
                  <>
                    <div className="cap-head">
                      <p className="cap-big">{fmt(ls.usedPallets[activeShift])} <span className="kpi-unit">/ {fmt(ls.palletsPerShift ?? 0)} {tr.capPalletsUnit}</span></p>
                      <Chip tone={ls.over ? "orange" : "green"}>{ls.over ? tr.capOver : tr.lnWithinLimit}</Chip>
                    </div>
                    <div className={`bar${ls.over ? " over" : ""}`} role="img" aria-label={tr.shPalletsLine.replace("{used}", fmt(ls.usedPallets[activeShift])).replace("{cap}", fmt(ls.palletsPerShift ?? 0))}><span style={{ width: `${Math.min(100, ((ls.palletsPerShift ?? 0) > 0 ? ls.usedPallets[activeShift] / (ls.palletsPerShift ?? 1) : 0) * 100)}%` }} /></div>
                    {ls.explanation && <p className="small muted">{ls.explanation}</p>}
                  </>
                ) : <Chip tone="orange">{tr.capNotEntered}</Chip>}
                <Link href="/capacity" className="arrow-link">{tr.lnOpenCapacity} →</Link>
              </SideCard>
            )}
          </aside>
        </div>
      )}
    </>
  );
}

const dayName = (date: string, tr: TrialLabels) => `${(tr.weekdays as Record<number, string>)[new Date(`${date}T00:00:00Z`).getUTCDay()]?.slice(0, 3) ?? ""} ${date.slice(5)}`;

/** The stock-building arithmetic from the engine's BuildExplanation, line by line (nothing is calculated here). */
function buildLines(b: BuildExplanation, tr: TrialLabels): ExplainLine[] {
  const type: ExplainLine = { label: tr.sbFilterType, value: b.type === "stock" ? tr.sbTypeStock : tr.sbTypeOrder };
  if (b.type === "order") {
    return [type, { label: tr.sbOrderLine, value: fmt(b.needed) }, { label: tr.sbRounded, value: fmt(b.rounded), sign: "=" }];
  }
  return [
    type,
    ...b.orderDays.map((d) => ({ label: `${dayName(d.date, tr)} · ${d.source === "confirmed" ? tr.sbDayConfirmed : tr.sbDayEstimated}`, value: fmt(d.quantity) })),
    { label: tr.sbConfirmed, value: fmt(b.confirmed) },
    { label: tr.sbEstimated, value: fmt(b.estimated), sign: "+" },
    ...(b.nextWeekPart ? [{ label: tr.sbNextWeek, value: fmt(b.nextWeekPart) }] : []),
    { label: tr.sbSafety, value: fmt(b.safety), sign: "+" },
    { label: tr.sbReserve, value: fmt(b.reserve), sign: "+" },
    { label: tr.sbSaldo, value: fmt(b.saldo), sign: "−" },
    { label: tr.sbNeeded, value: fmt(b.needed), sign: "=" },
    { label: tr.sbRounded, value: fmt(b.rounded), sign: "=" },
  ];
}
function buildSummary(b: BuildExplanation, tr: TrialLabels): string {
  if (b.type === "order") return tr.sbOrderReason;
  const text = tr.sbSummaryStock.replace("{n}", String(b.orderDays.length)).replace("{total}", fmt(b.confirmed + b.estimated)).replace("{est}", fmt(b.estimated)).replace("{next}", fmt(b.nextWeekPart));
  return b.fridayTarget !== undefined ? `${text} ${tr.sbFriday.replace("{pct}", fmt(b.fridayTarget * 100))}` : text;
}
