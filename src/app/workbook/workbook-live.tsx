// Weekly workbook (normal mode): the order source the server reads, the latest run and its problems.
import Link from "next/link";
import { createPlanNow } from "../actions";
import { isoWeek } from "@/lib/dates";
import { latestPlanRun } from "@/lib/db";
import { formatTimestamp, type Lang, type t } from "@/lib/i18n";
import { factoryNow } from "@/lib/dates";
import { Chip } from "../components/Chip";
import { InfoNote } from "../components/InfoNote";
import { KpiTile } from "../components/KpiTile";
import { PageHeader } from "../components/PageHeader";
import { Stepper } from "../components/Stepper";
import { IconAlert, IconBox, IconCheck } from "../components/icons";
import { SubmitButton } from "../submit-button";

export function WorkbookLive({ tr }: { tr: ReturnType<typeof t>; lang: Lang }) {
  const run = latestPlanRun();
  const week = run ? isoWeek(run.planDate) : isoWeek(factoryNow().date);
  const problems = run?.result?.problems.map((p) => tr.problem(p)) ?? [];
  const typed = run?.result?.problems ?? [];
  const missingColumns = [...new Set(typed.flatMap((p) => (p.kind === "header_missing" ? [p.column] : [])))];
  const invalidValues = typed.filter((p) => p.kind === "invalid_number").length;
  const flags = (run?.result?.registerCheck?.unknown.length ?? 0) + (run?.result?.registerCheck?.incomplete.length ?? 0);
  const ok = run?.status === "ok";
  return (
    <>
      <PageHeader
        eyebrow={tr.wbEyebrow.replace("{week}", String(week))}
        title={tr.wbTitle}
        subtitle={tr.wbSubtitle}
        status={<Chip tone={ok ? "green" : run ? "orange" : "neutral"}>{ok ? tr.statusPlanned : run ? tr.runFailed : tr.statusNone}</Chip>}
        actions={<form action={createPlanNow}><SubmitButton>{tr.createNow}</SubmitButton></form>}
      />
      <Stepper steps={tr.wbSteps} current={ok ? 3 : run ? 2 : 1} stepWord={tr.wbStepWord} doneWord={tr.wbReady} />

      <section className="card" aria-labelledby="wb1">
        <div className="panel-title"><h2 id="wb1">1. {tr.wbSteps[0]}</h2></div>
        <p>{tr.wbLiveHelp}</p>
        {run ? (
          <p className="muted small">
            {tr.wbLiveTitle}: <strong>{run.sourceLabel ?? "–"}</strong>
            {run.sourceVersion && <> ({tr.fileVersion} {formatTimestamp(run.sourceVersion)})</>} · {tr.wbLastRun}: {formatTimestamp(run.createdAt)} ({run.trigger === "manual" ? tr.manual : tr.scheduled})
          </p>
        ) : <p className="muted">{tr.noPlanYet}</p>}
      </section>

      <section className="card" aria-labelledby="wb2">
        <div className="panel-title"><h2 id="wb2">2. {tr.wbSteps[1]}</h2>{run && (
          <span className="chips">
            {missingColumns.length > 0 && <Chip tone="orange">{tr.wbStateMissing}</Chip>}
            {invalidValues > 0 && <Chip tone="orange">{tr.wbStateInvalid}</Chip>}
            {missingColumns.length === 0 && invalidValues === 0 && <Chip tone={problems.length || run.status === "error" ? "orange" : "green"}>{problems.length || run.status === "error" ? tr.wbWarnings : tr.wbReady}</Chip>}
          </span>
        )}</div>
        {run?.status === "error" && <div className="alert error" role="alert"><strong>{tr.runFailed}:</strong> {run.error}</div>}
        {missingColumns.length > 0 && <p><strong>{tr.wbMissingColumnsList}</strong> {missingColumns.map((c) => `\u201d${c}\u201d`).join(", ")}</p>}
        {run && run.status === "ok" && <p className="muted small">{problems.length === 0 ? tr.wbColumnsOk : tr.wbMissingColumnsNote}</p>}
        {problems.length > 0 && (<><h3>{tr.wbProblemsTitle}</h3><ul>{problems.map((p, i) => <li key={i}>{p}</li>)}</ul></>)}
        {!run && <p className="muted">{tr.noPlanYet}</p>}
      </section>

      <section className="card" aria-labelledby="wb3">
        <div className="panel-title"><h2 id="wb3">3. {tr.wbSteps[2]}</h2></div>
        {run?.result ? (
          <>
            <div className="review-grid">
              <KpiTile icon={<IconBox />} label={tr.wbReviewProducts} value={run.result.products.length} />
              <KpiTile icon={<IconCheck />} label={tr.wbReviewTotal} value={run.result.totalCartons} unit={tr.cartons.toLowerCase()} tone="healthy" />
              <KpiTile icon={<IconAlert />} label={tr.wbReviewRegister} value={flags} tone={flags > 0 ? "risk" : "neutral"} caption={flags > 0 ? <Link href="/register">{tr.navRegister}</Link> : undefined} />
            </div>
            <div className="actions">
              <Link href="/lines" className="btn">{tr.wbOpenLines}</Link>
              <Link href="/printout" className="btn secondary">{tr.navPrintout}</Link>
            </div>
          </>
        ) : <p className="muted">{tr.noPlanYet}</p>}
      </section>
      <InfoNote>{tr.footCartons}</InfoNote>
    </>
  );
}
