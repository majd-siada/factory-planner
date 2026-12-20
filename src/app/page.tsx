import { createPlanNow } from "./actions";
import { isoWeek } from "@/lib/dates";
import { latestPlanRun } from "@/lib/db";
import { formatPlanDate, formatTimestamp, t } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { SubmitButton } from "./submit-button";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const lang = await getLang();
  const tr = t(lang);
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

      {run?.result && (
        <>
          {run.result.problems.length > 0 && (
            <section className="alert warn" aria-labelledby="problems">
              <h2 id="problems">{tr.problems}</h2>
              <ul>{run.result.problems.map((p, i) => <li key={i}>{tr.problem(p)}</li>)}</ul>
            </section>
          )}

          <div className="lines">
            {run.result.lines.map(({ line, items }) => (
              <section key={line} className="card" aria-labelledby={`line-${line}`}>
                <h2 id={`line-${line}`}>{tr.line} {line} – {tr.lineNames[line]}</h2>
                {items.length === 0 ? (
                  <p className="muted">{tr.nothingOnLine}</p>
                ) : (
                  <table>
                    <thead><tr><th scope="col">{tr.product}</th><th scope="col" className="num">{tr.cartons}</th></tr></thead>
                    <tbody>
                      {items.map((i) => (
                        <tr key={i.product}><td>{i.product}</td><td className="num">{i.cartons}</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            ))}
          </div>
          <p className="total">{tr.total}: <strong>{run.result.totalCartons}</strong> {tr.cartons.toLowerCase()}</p>
        </>
      )}
    </>
  );
}
