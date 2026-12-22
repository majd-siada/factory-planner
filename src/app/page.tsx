import { createPlanNow, overrideGroupAction } from "./actions";
import { isoWeek } from "@/lib/dates";
import { latestPlanRun } from "@/lib/db";
import { formatPlanDate, formatTimestamp, t } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { SubmitButton } from "./submit-button";
import { PlanView } from "./plan-view";
import { LivePlan } from "./live-plan";
import { localiseShifts } from "@/lib/plan-extras";
import { explainPlanItem } from "@/lib/planning";
import { TrialPlanner } from "./trial-planner";
import { GroupPanel, NeedsManualAdd, RegisterCheckPanel } from "./plan-panels";
import { trialLabels } from "@/lib/i18n";
import { isTrialMode } from "@/lib/mode";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const lang = await getLang();
  const tr = t(lang);
  if (isTrialMode()) return <TrialPlanner lang={lang} tr={trialLabels(lang)} />;
  const run = latestPlanRun();

  return (
    <>
      <div className="page-head">
        <div>
          {run ? (
            <>
              <h1>{tr.planFor} {formatPlanDate(run.planDate, lang)}</h1>
              <p className="muted">
                {tr.week} {isoWeek(run.planDate)} · {tr.lastRun} {formatTimestamp(run.createdAt)} ({run.trigger === "manual" ? tr.manual : tr.scheduled})
                {run.sourceLabel && <> · {tr.source}: {run.sourceLabel} ({tr.fileVersion} {formatTimestamp(run.sourceVersion!)})</>}
              </p>
            </>
          ) : (
            <h1>{tr.appName}</h1>
          )}
        </div>
        <div className="actions">
          <form action={createPlanNow}>
            <SubmitButton>{tr.createNow}</SubmitButton>
          </form>
          {run?.status === "ok" && (
            <a className="button secondary" href={`/api/plan/pdf?lang=${lang}`}>{tr.downloadPdf}</a>
          )}
        </div>
      </div>

      {!run && <p>{tr.noPlanYet}</p>}

      {run?.status === "error" && (
        <div className="alert error" role="alert">
          <strong>{tr.runFailed}:</strong> {run.error}
        </div>
      )}

      {run?.result?.registerCheck && <RegisterCheckPanel check={run.result.registerCheck} labels={trialLabels(lang)} />}
      {run?.result?.groups && run.result.groups.length > 0 && <GroupPanel groups={run.result.groups} labels={trialLabels(lang)} action={overrideGroupAction} />}
      {run?.result?.shifts && run.result.shifts.length > 0 && <LivePlan tr={trialLabels(lang)} lang={lang} date={run.planDate} initial={localiseShifts(run.result.shifts, lang)} />}
      {run?.result && (
        <PlanView
          // Stored plans keep one language; explain again in the language of this visitor.
          lines={(run.result.shifts && run.result.shifts.length > 0 ? [] : run.result.lines).map((l) => ({ ...l, items: l.items.map((i) => ({ ...i, explanation: explainPlanItem(i, run.result!.lookaheadDays ?? 1, lang) })) }))}
          totalCartons={run.result.totalCartons}
          problems={run.result.problems.map((p) => tr.problem(p))}
          ruleText={tr.ruleExplain(run.result.lookaheadDays ?? 1)}
          labels={tr}
        />
      )}
      {run?.result?.needsManualAdd && run.result.needsManualAdd.length > 0 && <NeedsManualAdd items={run.result.needsManualAdd} labels={trialLabels(lang)} />}
    </>
  );
}
