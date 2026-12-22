"use client";
// Production lines page: header + the line plan.
import type { Lang, TrialLabels } from "@/lib/i18n";
import { Chip } from "../components/Chip";
import { InfoNote } from "../components/InfoNote";
import { PageHeader } from "../components/PageHeader";
import { usePlanSource } from "../plan-session";
import { LinePlan } from "./line-plan";

export function LinesView({ tr, lang, trial, date, hasRun = true }: { tr: TrialLabels; lang: Lang; trial: boolean; date?: string; hasRun?: boolean }) {
  const src = usePlanSource({ trial, lang, date, tr, enabled: hasRun });
  const { plan } = src;
  const planDate = plan?.date ?? date ?? "";
  return (
    <>
      <PageHeader
        eyebrow={`${tr.shellEyebrow}${plan?.week ? ` / ${tr.weekWord} ${plan.week}` : ""}`}
        title={tr.lnTitle}
        subtitle={tr.lnSubtitle}
        status={plan ? <Chip tone={hasRun ? "green" : "neutral"} dot>{planDate} · {hasRun ? tr.statusPlanned : tr.statusDraft}</Chip> : <Chip dot>{tr.statusNone}</Chip>}
      />
      <LinePlan tr={tr} src={src} date={date} />
      <InfoNote>{tr.footCartons}</InfoNote>
    </>
  );
}
