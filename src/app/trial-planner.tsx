"use client";
// Trial home page: upload the order Excel, see the plan, download the PDF.
// The file goes to /api/trial/plan and nothing is stored on the server.
import { useEffect, useRef, useState } from "react";
import type { Lang, TrialLabels } from "@/lib/i18n";
import type { Line, PlanItem, ProductRef } from "@/lib/planning";
import { MAX_UPLOAD_BYTES } from "@/lib/limits";
import { factoryNow, nextDateOnWeekday, weekdayOf } from "@/lib/dates";
import type { PlanExtras } from "@/lib/register-types";
import { PlanView } from "./plan-view";
import { GroupPanel, NeedsManualAdd, RegisterCheckPanel } from "./plan-panels";
import { readTrialRegister, rememberProducts } from "./register/trial-register";


interface PlanResponse extends PlanExtras {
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
  // Production weekday + the calendar date it means (nearest upcoming; the user may edit the date).
  const [weekday, setWeekday] = useState<number | null>(null);
  const [date, setDate] = useState("");
  const [overrides, setOverrides] = useState<{ groupOverride1?: string; groupOverride2?: string }>({});

  // Read the saved register after the first render (localStorage only exists in the browser).
  useEffect(() => {
    const today = factoryNow().date;
    const tomorrow = nextDateOnWeekday(today, (weekdayOf(today) + 1) % 7);
    setDate(tomorrow);
    setWeekday(weekdayOf(tomorrow));
  }, []);

  function pickWeekday(d: number) {
    setWeekday(d);
    setDate(nextDateOnWeekday(factoryNow().date, d));
  }
  function pickDate(v: string) {
    setDate(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) setWeekday(weekdayOf(v));
  }

  // The form as it was when the plan on screen was made, so the PDF always matches the screen
  // even if the user changes a field afterwards.
  const shownForm = useRef<FormData | null>(null);

  async function send(format: "json" | "pdf", extra?: typeof overrides) {
    const data = format === "pdf" && shownForm.current ? new FormData() : new FormData(formRef.current!);
    if (format === "pdf" && shownForm.current) for (const [k, v] of shownForm.current) data.append(k, v);
    data.set("lang", lang);
    data.set("format", format);
    if (format === "json") data.set("register", JSON.stringify(readTrialRegister()));
    for (const [k, v] of Object.entries(extra ?? overrides)) if (v) data.set(k, v);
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
        if (res.status === 422 && Array.isArray(body.errors) && body.errors.length > 0) {
          // The register kept in this browser has invalid cells: say which ones.
          const list = (body.errors as { id: string; field: string; code: string }[]).slice(0, 5)
            .map((e) => `${e.id || "–"} · ${tr.regCols[e.field] ?? e.field}: ${tr.valErrors[e.code] ?? tr.valErrors.invalid}`).join("; ");
          setError(`${tr.regPlanErrors} ${list} (${tr.navRegister})`);
        } else {
          setError(tr.uploadErrors[body.error] ?? tr.uploadErrors.unreadable);
        }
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
        const next = (await res.json()) as PlanResponse;
        setPlan(next);
        shownForm.current = data;
        rememberProducts(next.products); // so the register page has a row for every product on the sheet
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
        <div className="daydate">
          <label>
            {tr.dayPicker}
            <select name="weekday" value={weekday ?? ""} onChange={(e) => pickWeekday(Number(e.target.value))}>
              {[1, 2, 3, 4, 5, 6, 0].map((d) => <option key={d} value={d}>{tr.weekdays[d]}</option>)}
            </select>
          </label>
          <label>
            {tr.dayPickerDate}
            <input type="date" name="date" value={date} onChange={(e) => pickDate(e.target.value)} aria-describedby="daypicker-hint" required />
          </label>
        </div>
        <p id="daypicker-hint" className="muted small">{tr.dayPickerHint}</p>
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
          {plan.sheet && !plan.sheet.found && (
            <div className="alert warn" role="alert">{tr.sheetMissing.replace("{sheet}", plan.sheet.name)}</div>
          )}
          {plan.registerCheck && <RegisterCheckPanel check={plan.registerCheck} labels={tr} />}
          {plan.groups && plan.groups.length > 0 && (
            <GroupPanel
              groups={plan.groups}
              labels={tr}
              busy={busy}
              onOverride={(line, group) => {
                const next = { ...overrides, [`groupOverride${line}`]: group || undefined };
                setOverrides(next);
                void send("json", next);
              }}
            />
          )}
          <PlanView lines={plan.lines} totalCartons={plan.totalCartons} problems={plan.problems} ruleText={plan.ruleText} labels={tr} />
          {plan.needsManualAdd && <NeedsManualAdd items={plan.needsManualAdd} labels={tr} />}
        </section>
      )}

      <p className="small"><a href="/register">{tr.navRegister}</a></p>
    </>
  );
}
