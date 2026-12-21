"use client";
// Trial home page: upload the order Excel, see the plan, download the PDF.
// The file goes to /api/trial/plan and nothing is stored on the server.
import { useEffect, useRef, useState } from "react";
import type { Lang, TrialLabels } from "@/lib/i18n";
import type { Line, PlanItem, ProductRef } from "@/lib/planning";
import { MAX_UPLOAD_BYTES } from "@/lib/limits";
import { sanitizeRegister, type Register } from "@/lib/products";
import { PlanView } from "./plan-view";
import { RegisterTable } from "./register-editor";

// The trial saves nothing on the server, so the product register lives in this browser.
const STORAGE_KEY = "planner.register.v1";

interface PlanResponse {
  title: string;
  week: number;
  lines: { line: Line; items: PlanItem[] }[];
  totalCartons: number;
  problems: string[];
  ruleText: string;
  products: ProductRef[];
}

export function TrialPlanner({ lang, tr }: { lang: Lang; tr: TrialLabels }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [register, setRegister] = useState<Register>({});
  const [registerError, setRegisterError] = useState(false);

  // Read the saved register after the first render (localStorage only exists in the browser).
  useEffect(() => {
    try {
      setRegister(sanitizeRegister(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}")));
    } catch {
      /* nothing saved yet, or unreadable: start empty */
    }
  }, []);

  function updateRegister(next: Register) {
    setRegister(next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  }

  function exportRegister() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(register, null, 2)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: "produktregister.json" }).click();
    URL.revokeObjectURL(url);
  }

  async function importRegister(file: File | undefined) {
    if (!file) return;
    try {
      const next = sanitizeRegister(JSON.parse(await file.text()));
      setRegisterError(false);
      updateRegister({ ...register, ...next });
    } catch {
      setRegisterError(true);
    }
  }

  // The form as it was when the plan on screen was made, so the PDF always matches the screen
  // even if the user changes a field afterwards.
  const shownForm = useRef<FormData | null>(null);

  async function send(format: "json" | "pdf") {
    const data = format === "pdf" && shownForm.current ? new FormData() : new FormData(formRef.current!);
    if (format === "pdf" && shownForm.current) for (const [k, v] of shownForm.current) data.append(k, v);
    data.set("lang", lang);
    data.set("format", format);
    if (format === "json") data.set("register", JSON.stringify(register));
    const file = data.get("file");
    if (file instanceof File && file.size > MAX_UPLOAD_BYTES) {
      setError(tr.uploadErrors.too_large);
      setPlan(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/trial/plan", { method: "POST", body: data });
      if (!res.ok) {
        // 413 comes from Vercel itself (request too large), not as JSON from our code.
        const body = res.status === 413 ? { error: "too_large" } : await res.json().catch(() => ({ error: "unreadable" }));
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
        shownForm.current = data;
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
        <label>
          {tr.quantityBasis}
          <select name="basis" defaultValue="suggestion">
            {Object.entries(tr.basisOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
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

      {plan && plan.products.length > 0 && (
        <details className="card">
          <summary><h2 className="inline">{tr.registerTitle}</h2></summary>
          <p className="muted small">{tr.registerLocalNote}</p>
          <div className="actions register-actions">
            <button type="button" className="button secondary" onClick={exportRegister}>{tr.exportRegister}</button>
            <label className="button secondary">
              {tr.importRegister}
              <input type="file" accept=".json,application/json" className="visually-hidden" onChange={(e) => void importRegister(e.target.files?.[0])} />
            </label>
          </div>
          {registerError && <p className="alert error" role="alert">{tr.importFailed}</p>}
          <RegisterTable products={plan.products} value={register} onChange={updateRegister} tr={tr} guessLabels />
        </details>
      )}
    </>
  );
}
