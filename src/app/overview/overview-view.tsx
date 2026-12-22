"use client";
// Overview: the five key figures, today's plan per line and what needs attention.
// Figures come from /api/kpi and the plan response; the only sums here are display totals.
import Link from "next/link";
import { useMemo } from "react";
import type { Lang, TrialLabels } from "@/lib/i18n";
import { addDays, factoryNow, isoWeek } from "@/lib/dates";
import { ScrollRegion } from "../components/ScrollRegion";
import { Chip } from "../components/Chip";
import { InfoNote } from "../components/InfoNote";
import { KpiTile } from "../components/KpiTile";
import { PageHeader } from "../components/PageHeader";
import { SideCard } from "../components/SideCard";
import { IconAlert, IconBox, IconCheck, IconKpi, IconTarget } from "../components/icons";
import { useKpis } from "../kpi-client";
import { usePlanSource } from "../plan-session";

const DAYS = 28;

export function OverviewView({ tr, lang, trial, date, hasRun = true }: { tr: TrialLabels; lang: Lang; trial: boolean; date?: string; hasRun?: boolean }) {
  const src = usePlanSource({ trial, lang, date, tr, enabled: hasRun });
  const { plan } = src;
  const to = plan?.date ?? date ?? factoryNow().date;
  const from = addDays(to, -DAYS);
  const { kpi, busy: kpiBusy } = useKpis({ trial, lang, from, to, enabled: !!plan, tr });
  const week = plan?.week ?? isoWeek(factoryNow().date);

  const planned = useMemo(() => Object.values(kpi?.plannedVsRequired.byWeek ?? {}).reduce((a, w) => a + w.planned, 0), [kpi]);
  const required = useMemo(() => Object.values(kpi?.plannedVsRequired.byWeek ?? {}).reduce((a, w) => a + w.required, 0), [kpi]);

  const shifts = plan?.shifts ?? [];
  const over = shifts.filter((s) => s.over || s.warning === "over_capacity");
  const assumed = new Set(shifts.flatMap((s) => s.assumedPallets ?? [])).size;
  const flags = (plan?.registerCheck?.unknown.length ?? 0) + (plan?.registerCheck?.incomplete.length ?? 0);
  const sheetMissing = plan?.sheet && !plan.sheet.found ? plan.sheet.name : null;
  const attention: string[] = [
    ...(sheetMissing ? [tr.ovAttSheet.replace("{sheet}", sheetMissing)] : []),
    ...(flags ? [tr.ovAttRegister.replace("{n}", String(flags))] : []),
    ...(over.length ? [tr.ovAttOver.replace("{n}", String(over.length))] : []),
    ...(assumed ? [tr.ovAttAssumed.replace("{n}", String(assumed))] : []),
    ...(plan?.problems.length ? [tr.ovAttProblems.replace("{n}", String(plan.problems.length))] : []),
  ];

  return (
    <>
      <PageHeader
        eyebrow={`${tr.shellEyebrow} / ${tr.weekWord} ${week}`}
        title={tr.ovTitle}
        subtitle={tr.ovSubtitle}
        status={plan ? <Chip tone={hasRun ? "green" : "neutral"}>{to} · {hasRun ? tr.statusPlanned : tr.statusDraft}</Chip> : <Chip>{tr.statusNone}</Chip>}
      />
      {src.error && <div className="alert error" role="alert">{src.error.message}</div>}

      <h2 className="sr-only">{tr.ovKpiPeriod.replace("{n}", String(DAYS))}</h2>
      <div className="kpi-row">
        <KpiTile icon={<IconAlert />} label={tr.ovShortage} value={kpi?.shortages.count ?? "–"} tone={(kpi?.shortages.count ?? 0) > 0 ? "risk" : "neutral"} caption={kpi ? tr.ovShortageCap.replace("{n}", String(kpi.shortages.count)) : undefined} />
        <KpiTile icon={<IconBox />} label={tr.ovExcess} value={kpi?.excessDays.count ?? "–"} caption={kpi ? tr.ovExcessCap.replace("{n}", String(kpi.excessDays.count)) : undefined} />
        <KpiTile icon={<IconCheck />} label={tr.ovPlannedVsNeed} value={kpi ? planned : "–"} unit={tr.cartons.toLowerCase()} tone="healthy" caption={kpi ? tr.ovPlannedVsNeedCap.replace("{n}", String(required)) : undefined} />
        <KpiTile icon={<IconTarget />} label={tr.ovNotProduced} value={kpi?.notProducedCartons.total ?? "–"} unit={tr.cartons.toLowerCase()} tone={(kpi?.notProducedCartons.total ?? 0) > 0 ? "risk" : "neutral"} caption={kpi ? tr.ovNotProducedCap : undefined} />
        <KpiTile icon={<IconKpi />} label={tr.ovAccuracy} value={kpi?.forecastAccuracy.wape == null ? "–" : `${Math.round(kpi.forecastAccuracy.wape * 10) / 10} %`} caption={kpi ? tr.ovAccuracyCap : undefined} />
      </div>
      {!plan ? null : !kpi && <p className="muted small" role="status">{kpiBusy ? tr.ovKpiLoading : tr.ovKpiNeedsFile}</p>}

      <div className="split">
        <section className="card" aria-labelledby="ov-plan">
          <div className="panel-title"><h2 id="ov-plan">{plan ? tr.ovPlanToday.replace("{date}", to) : tr.ovPlanToday.replace("{date}", "")}</h2><Link href="/lines" className="btn secondary small-btn">{tr.navLines}</Link></div>
          {!plan ? (
            <><p className="muted">{tr.ovPlanNone}</p><Link href="/workbook" className="btn">{tr.navWorkbook}</Link></>
          ) : (
            <ScrollRegion label={tr.ovPlanToday.replace("{date}", to)}>
              <table className="dt">
                <thead><tr><th scope="col">{tr.ovColLine}</th><th scope="col">{tr.ovColSetup}</th><th scope="col" className="num">{tr.ovColCartons}</th><th scope="col">{tr.ovColCapacity}</th></tr></thead>
                <tbody>
                  {[...shifts].sort((a, b) => a.line - b.line).map((s) => {
                    const cartons = [...s.day, ...s.evening].reduce((a, i) => a + (i.quantity ?? i.cartons), 0);
                    const g = plan.groups?.find((x) => x.line === s.line);
                    return (
                      <tr key={s.line} className={s.over ? "over-row" : undefined}>
                        <th scope="row">{s.line} – {tr.lineNames[s.line]}</th>
                        <td>{g?.chosen ? <Chip tone="teal">{g.chosen}</Chip> : <span className="muted">–</span>}</td>
                        <td className="num">{cartons}</td>
                        <td>
                          {s.line === 5 && s.palletsPerShift === null ? <Chip>{tr.ovCapNotEntered}</Chip>
                            : s.warning === "capacity_not_entered" || s.palletsPerShift === null ? <Chip tone="neutral">{tr.ovCapNotEntered}</Chip>
                            : s.over ? <Chip tone="orange">{tr.ovCapOver.replace("{n}", String(Math.round((s.overBy ?? 0) * 10) / 10))}</Chip>
                            : <Chip tone="green">{tr.ovCapSpare.replace("{n}", String(Math.round(s.spare * 10) / 10))}</Chip>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ScrollRegion>
          )}
        </section>
        <aside className="split-side" style={{ position: "static" }} aria-label={tr.ovAttention}>
          <SideCard eyebrow={tr.ovAttention} tone={attention.length ? "warn" : "ok"}>
            {attention.length === 0 ? <p>{tr.ovAttentionNone}</p> : <ul>{attention.map((a) => <li key={a}>{a}</li>)}</ul>}
          </SideCard>
        </aside>
      </div>
      <InfoNote>{tr.footCartons}</InfoNote>
    </>
  );
}
