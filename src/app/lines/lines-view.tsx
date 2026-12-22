"use client";
// Production lines: tabs per line, Day / Kväll switch, grouped table, "Why N cartons?" panel and the
// shift capacity card. Every figure is the engine's (plan response); nothing is calculated here
// except the shift footer sum.
import Link from "next/link";
import { useMemo, useState } from "react";
import type { Lang, TrialLabels } from "@/lib/i18n";
import type { PlanItem } from "@/lib/planning";
import type { LineShifts, ShiftName } from "@/lib/settings-types";
import { Chip } from "../components/Chip";
import { DataTable, GroupRow } from "../components/DataTable";
import { ExplainPanel } from "../components/ExplainPanel";
import { InfoNote } from "../components/InfoNote";
import { PageHeader } from "../components/PageHeader";
import { SegmentedSwitch } from "../components/SegmentedSwitch";
import { SideCard } from "../components/SideCard";
import { Tabs } from "../components/Tabs";
import { IconChevron } from "../components/icons";
import { fmt } from "../format";
import { useSettings } from "../settings-store";
import { usePlanSource } from "../plan-session";

const key = (i: PlanItem) => i.id;

export function LinesView({ tr, lang, trial, date, hasRun = true }: { tr: TrialLabels; lang: Lang; trial: boolean; date?: string; hasRun?: boolean }) {
  const src = usePlanSource({ trial, lang, date, tr, enabled: hasRun });
  const [settings, setSettings] = useSettings();
  const [line, setLine] = useState<number>(1);
  const [shift, setShift] = useState<ShiftName>("day");
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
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

  const total = items.reduce((a, i) => a + (i.quantity ?? i.cartons), 0);
  const names = new Map(items.map((i) => [i.id, i.product]));
  const week = plan?.week;

  return (
    <>
      <PageHeader
        eyebrow={`${tr.shellEyebrow}${week ? ` / ${tr.weekWord} ${week}` : ""}`}
        title={tr.lnTitle}
        subtitle={tr.lnSubtitle}
        status={plan ? <Chip tone={hasRun ? "green" : "neutral"}>{planDate} · {hasRun ? tr.statusPlanned : tr.statusDraft}</Chip> : <Chip>{tr.statusNone}</Chip>}
      />
      {src.error && <div className="alert error" role="alert">{src.error.message}</div>}
      {!plan ? (
        <section className="card"><p className="muted">{trial ? tr.lnUploadFirst : tr.lnNoPlan}</p><Link href="/workbook" className="btn">{tr.navWorkbook}</Link></section>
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
                {order.length > 1 && <button type="button" className="secondary small-btn" disabled={src.busy} onClick={sequence}>{tr.lnSequence}</button>}
              </div>
              {note && <p className="muted small" role="status">{note}</p>}
              {ls && (ls.over || ls.warning === "over_capacity") && <div className="alert warn" role="alert">{tr.shOverWarn.replace("{n}", fmt(ls.overBy ?? 0))}</div>}

              {items.length === 0 ? <p className="muted">{tr.lnNoItems}</p> : (
                <DataTable caption={`${tr.lineNames[ls!.line]} – ${activeShift === "day" ? tr.shDay : tr.shEvening}`}>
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
                          <td className={`num plain${(i.available ?? 0) < 0 ? " negative" : ""}`}>{i.available ?? i.stock}{(i.available ?? 0) < 0 && <span className="sr-only"> ({tr.pvNegative})</span>}</td>
                          <td className="num plain">{i.forecast ?? i.orders}</td>
                          <td className="num plain">{i.rounded ?? i.cartons}</td>
                          <td className="num">{i.quantity ?? i.cartons}</td>
                          <td className="decision">
                            {i.addedFromSuggestion ? <Chip tone="neutral">{tr.lnDecAdded}</Chip> : i.assumed ? <Chip tone="orange" title={tr.dAssumedHelp}>{tr.lnDecReview}</Chip> : <Chip tone="green">{tr.lnDecSuggested}</Chip>}
                            {twoShifts && <button type="button" className="secondary small-btn" disabled={src.busy} onClick={() => move(i, activeShift === "day" ? "evening" : "day")}>{activeShift === "day" ? tr.shMoveToEvening : tr.shMoveToDay}<span className="sr-only"> {i.product}</span></button>}
                            {i.addedFromSuggestion && <button type="button" className="secondary small-btn" disabled={src.busy} onClick={() => remove(i)}>{tr.shRemove}<span className="sr-only"> {i.product}</span></button>}
                          </td>
                          <td><button type="button" className="icon-btn" onClick={() => setSelected(i.id)} aria-label={`${tr.lnDetails}: ${i.product}`}><IconChevron /></button></td>
                        </tr>
                      ))}
                    </tbody>
                  ))}
                  <tfoot><tr><th scope="row" colSpan={4}>{tr.lnShiftTotal}</th><td className="num">{total}</td><td colSpan={2}>{tr.cartons.toLowerCase()}</td></tr></tfoot>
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
                title={tr.lnWhy.replace("{n}", String(item.quantity ?? item.cartons))}
                lines={[
                  { label: tr.lnOnHand, value: String(item.stock) },
                  ...(item.reserve !== undefined ? [{ label: tr.lnReserve, value: String(item.reserve), sign: "−" as const }] : []),
                  ...(item.incoming ? [{ label: tr.lnIncoming, value: String(item.incoming), sign: "+" as const }] : []),
                  ...(item.position !== undefined ? [{ label: tr.lnPosition, value: String(item.position), sign: "=" as const }] : []),
                  ...(item.forecast !== undefined ? [{ label: tr.lnForecast, value: String(item.forecast) }] : []),
                  ...(item.safety !== undefined ? [{ label: tr.lnSafety, value: String(item.safety), sign: "+" as const }] : []),
                  ...(item.target !== undefined ? [{ label: tr.lnTarget, value: String(item.target), sign: "=" as const }] : []),
                  ...(item.netRequirement !== undefined ? [{ label: tr.lnNeeded, value: String(item.netRequirement) }] : []),
                  ...(item.rounded !== undefined ? [{ label: tr.lnRounded, value: `${item.rounded}${item.pallets !== undefined && item.palletSize ? ` (${item.pallets} × ${item.palletSize})` : ""}`, sign: "=" as const }] : []),
                ]}
                summary={item.explanation}
                finalSay={tr.lnFinalSay}
              />
            ) : (
              <SideCard title={tr.lnWhyNone}><p className="muted">{tr.lnSelectRow}</p></SideCard>
            )}
            {ls && ls.line !== 5 && (
              <SideCard title={tr.lnShiftCapacity}>
                {ls.capacityPallets ? (
                  <>
                    <div className={`bar${ls.over ? " over" : ""}`} role="img" aria-label={tr.shPalletsLine.replace("{used}", fmt(ls.usedPallets[activeShift])).replace("{cap}", fmt(ls.palletsPerShift ?? 0))}><span style={{ width: `${Math.min(100, ((ls.palletsPerShift ?? 0) > 0 ? ls.usedPallets[activeShift] / (ls.palletsPerShift ?? 1) : 0) * 100)}%` }} /></div>
                    <p className="small">{tr.shPalletsLine.replace("{used}", fmt(ls.usedPallets[activeShift])).replace("{cap}", fmt(ls.palletsPerShift ?? 0))}</p>
                  </>
                ) : <Chip tone="orange">{tr.capNotEntered}</Chip>}
                <Link href="/capacity">{tr.lnOpenCapacity}</Link>
              </SideCard>
            )}
          </aside>
        </div>
      )}
      <InfoNote>{tr.footCartons}</InfoNote>
    </>
  );
}
