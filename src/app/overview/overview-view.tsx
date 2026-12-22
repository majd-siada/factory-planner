"use client";
// Production overview: production date + workbook card, the five key figures and the line plan.
// Figures come from /api/kpi and the plan response; the only sums here are display totals.
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { Lang, TrialLabels } from "@/lib/i18n";
import { addDays, factoryNow, isoWeek } from "@/lib/dates";
import { Chip } from "../components/Chip";
import { InfoNote } from "../components/InfoNote";
import { KpiTile } from "../components/KpiTile";
import { PageHeader } from "../components/PageHeader";
import { IconAlert, IconBox, IconCalendar, IconCheck, IconFile, IconKpi, IconTarget } from "../components/icons";
import { fmt } from "../format";
import { useKpis } from "../kpi-client";
import { LearnChanged } from "../learn/learn-changed";
import { LinePlan } from "../lines/line-plan";
import { workbookInfo } from "../local/idb";
import { usePlanSource } from "../plan-session";

const DAYS = 28;

export function OverviewView({ tr, lang, trial, date, hasRun = true, sourceLabel }: { tr: TrialLabels; lang: Lang; trial: boolean; date?: string; hasRun?: boolean; sourceLabel?: string | null }) {
  const src = usePlanSource({ trial, lang, date, tr, enabled: hasRun });
  const { plan } = src;
  const to = plan?.date ?? date ?? factoryNow().date;
  const from = addDays(to, -DAYS);
  const { kpi, busy: kpiBusy } = useKpis({ trial, lang, from, to, enabled: !!plan, tr });
  const week = plan?.week ?? isoWeek(factoryNow().date);
  const [fileName, setFileName] = useState<string | null>(sourceLabel ?? null);
  useEffect(() => { if (trial) void workbookInfo().then((f) => setFileName(f?.name ?? null)); }, [trial, plan]);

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
  const dateLabel = new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "sv-SE", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${to}T00:00:00Z`));
  const ready = !!plan;

  return (
    <>
      <PageHeader
        eyebrow={`${tr.shellEyebrow} / ${tr.weekWord} ${week}`}
        title={tr.ovHeading}
        subtitle={tr.ovSubtitle2}
        status={<Chip tone="neutral" dot>{ready && hasRun ? tr.statusPlanned : ready ? tr.statusDraft : tr.statusNone}</Chip>}
      />
      {src.error && <div className="alert error" role="alert">{src.error.message}</div>}
      {trial && <LearnChanged tr={tr} link="register" />}

      <section className="context-card" aria-label={tr.ovWorkbook}>
        <div className="context-item">
          <span className="kpi-icon"><IconCalendar /></span>
          <div><p className="context-label">{tr.ovProdDate}</p><p className="context-value">{ready || date ? dateLabel : "–"}</p></div>
        </div>
        <div className="context-item grow">
          <span className="kpi-icon"><IconFile /></span>
          <div>
            <p className="context-value">{fileName ?? tr.ovNoWorkbook}</p>
            <p className="context-label">{ready ? tr.ovWorkbookImported : tr.ovPlanNone}</p>
          </div>
          {ready && <Chip tone="green">✓ {tr.ovImported}</Chip>}
        </div>
        <Link href="/workbook" className="btn secondary">{tr.ovReplace}</Link>
      </section>

      {attention.length > 0 && <div className="alert warn" role="status"><strong>{tr.ovAttention}:</strong> {attention.join(" · ")}</div>}

      <h2 className="sr-only">{tr.ovKpiPeriod.replace("{n}", String(DAYS))}</h2>
      <div className="kpi-row">
        <KpiTile tint="orange" icon={<IconAlert />} label={tr.ovShortage} value={kpi?.shortages.count ?? "–"} tone={(kpi?.shortages.count ?? 0) > 0 ? "risk" : "neutral"} caption={kpi ? tr.ovShortageCap.replace("{n}", String(kpi.shortages.count)) : undefined} />
        <KpiTile tint="blue" icon={<IconBox />} label={tr.ovExcess} value={kpi?.excessDays.count ?? "–"} caption={kpi ? tr.ovExcessCap.replace("{n}", String(kpi.excessDays.count)) : undefined} />
        <KpiTile tint="green" icon={<IconCheck />} label={tr.ovPlannedVsNeed} value={kpi ? fmt(planned) : "–"} unit={kpi ? `/ ${fmt(required)} ${tr.cartons.toLowerCase()}` : undefined} tone="healthy" caption={kpi && required > 0 ? undefined : undefined} />
        <KpiTile tint="purple" icon={<IconTarget />} label={tr.ovNotProduced} value={kpi ? fmt(kpi.notProducedCartons.total) : "–"} unit={tr.cartons.toLowerCase()} tone={(kpi?.notProducedCartons.total ?? 0) > 0 ? "risk" : "neutral"} caption={kpi ? tr.ovNotProducedCap : undefined} />
        <KpiTile tint="green" icon={<IconKpi />} label={tr.ovAccuracyTitle} value={kpi?.forecastAccuracy.accuracyPct == null ? "–" : `${kpi.forecastAccuracy.accuracyPct}`} unit={kpi?.forecastAccuracy.accuracyPct == null ? undefined : "%"} tone="healthy" caption={kpi ? tr.ovAccuracyCap2 : undefined} />
      </div>
      {ready && !kpi && <p className="muted small" role="status">{kpiBusy ? tr.ovKpiLoading : tr.ovKpiNeedsFile}</p>}

      <section className="card plan-card" aria-labelledby="ov-line-plan">
        <div className="panel-title"><div><h2 id="ov-line-plan">{tr.ovLinePlan}</h2><p className="muted small">{tr.ovLinePlanSub}</p></div></div>
        <LinePlan tr={tr} src={src} date={date} />
      </section>
      <InfoNote>{tr.footCartons}</InfoNote>
    </>
  );
}
