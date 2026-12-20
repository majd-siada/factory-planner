"use client";
// Trial home page: upload the order Excel, see the plan, download the PDF.
// The file goes to /api/trial/plan and nothing is stored on the server.
import { useRef, useState } from "react";
import type { Lang, TrialLabels } from "@/lib/i18n";
import type { Line, PlanItem } from "@/lib/planning";
import { PlanView } from "./plan-view";

interface PlanResponse {
  title: string;
  week: number;
  lines: { line: Line; items: PlanItem[] }[];
  totalCartons: number;
  problems: string[];
  ruleText: string;
}

export function TrialPlanner({ lang, tr }: { lang: Lang; tr: TrialLabels }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(format: "json" | "pdf") {
    const data = new FormData(formRef.current!);
    data.set("lang", lang);
    data.set("format", format);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/trial/plan", { method: "POST", body: data });
      if (!res.ok) {
        const body = await res.json().catch(() => ({ error: "unreadable" }));
        setError(tr.uploadErrors[body.error] ?? tr.uploadErrors.unreadable);
        if (format === "json") setPlan(null);
        return;
      }
      if (format === "pdf") {
        const url = URL.createObjectURL(await res.blob());
        const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "Plan.pdf";
        const a = Object.assign(document.createElement("a"), { href: url, download: name });
        a.click();
        URL.revokeObjectURL(url);
      } else {
        setPlan(await res.json());
      }
    } catch {
      setError(tr.uploadErrors.unreadable);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>{tr.appName} <span className="badge">{tr.trialTitle}</span></h1>
      <p className="muted">{tr.trialIntro}</p>

      <form
        ref={formRef}
        className="card upload"
        onSubmit={(e) => {
          e.preventDefault();
          void send("json");
        }}
      >
        <label>
          {tr.orderFileLabel}
          <input type="file" name="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required />
        </label>
        <label>
          {tr.planDay}
          <select name="weekday" defaultValue="">
            <option value="">{tr.nextWorkingDayOption}</option>
            {[1, 2, 3, 4, 5, 6, 0].map((d) => <option key={d} value={d}>{tr.weekdays[d]}</option>)}
          </select>
        </label>
        <label>
          {tr.orDate}
          <input type="date" name="date" />
        </label>
        <label>
          {tr.lookahead}
          <select name="lookahead" defaultValue="1">
            {tr.lookaheadOptions.map((label, n) => <option key={n} value={n}>{label}</option>)}
          </select>
        </label>
        <button type="submit" disabled={busy} aria-busy={busy}>{busy ? tr.working : tr.createPlan}</button>
        {plan && (
          <button type="button" className="button secondary" disabled={busy} onClick={() => void send("pdf")}>
            {tr.downloadPdf}
          </button>
        )}
      </form>
      <p className="muted small">{tr.trialLinesNote}</p>

      {error && <div className="alert error" role="alert">{error}</div>}

      {plan && (
        <section aria-live="polite">
          <h2 className="plan-title">{plan.title} · {tr.week} {plan.week}</h2>
          <PlanView lines={plan.lines} totalCartons={plan.totalCartons} problems={plan.problems} ruleText={plan.ruleText} labels={tr} />
        </section>
      )}
    </>
  );
}
