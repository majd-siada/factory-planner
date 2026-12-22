"use client";
// Trial home page: upload the order Excel, see the plan, download the PDF.
// The file goes to /api/trial/plan and nothing is stored on the server.
import { useEffect, useRef, useState } from "react";
import type { Lang, TrialLabels } from "@/lib/i18n";
import type { Line, PlanItem, ProductRef } from "@/lib/planning";
import { MAX_UPLOAD_BYTES } from "@/lib/limits";
import { addDays, factoryNow, weekdayOf } from "@/lib/dates";
import type { PlanExtras } from "@/lib/register-types";
import { PlanView } from "./plan-view";
import { explainPlanItem } from "@/lib/planning";
import { ShiftPlan } from "./shift-plan";
import { readSettings, writeSettings } from "./settings-store";
import { LAST_SHIFTS_KEY } from "./shift-keys";
import type { PlanPpicExtras } from "@/lib/settings-types";
import { GroupPanel, NeedsManualAdd, RegisterCheckPanel } from "./plan-panels";
import { readTrialRegister, rememberProducts } from "./register/trial-register";


interface PlanResponse extends PlanExtras, PlanPpicExtras {
  title: string;
  week: number;
  lines: { line: Line; items: PlanItem[] }[];
  totalCartons: number;
  problems: string[];
  ruleText: string;
  products: ProductRef[];
}

/** "capacity.lines.1.palletsPerShift" -> "Linje 1, Pallar per skift"; "adjustments.0.value" -> "Prognosjustering 1, Värde". */
function describeSettingsPath(path: string, tr: TrialLabels): string {
  const parts = path.split(".");
  const field = (k: string) => ({ palletsPerShift: tr.capPallets, shifts: tr.capShifts, shiftOverrides: tr.capOverrides, value: tr.adjValue, from: tr.adjFrom, to: tr.adjTo, reason: tr.adjReason, mode: tr.adjMode, scope: tr.adjScope } as Record<string, string>)[k] ?? k;
  if (parts[0] === "capacity" && parts[1] === "lines") return `${tr.capTitle}: ${tr.line} ${parts[2]}, ${field(parts[3] ?? "")}`;
  if (parts[0] === "adjustments") return `${tr.adjTitle} ${Number(parts[1]) + 1}, ${field(parts[2] ?? "")}`;
  return path;
}

function adjustmentBadges(plan: PlanPpicExtras): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const a of plan.adjustmentsApplied ?? []) (out[a.productId] ??= []).push(a.label);
  return out;
}

export function TrialPlanner({ lang, tr }: { lang: Lang; tr: TrialLabels }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorLink, setErrorLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Production date (default: tomorrow, Stockholm). The weekday is derived from it and shown read-only.
  const [date, setDate] = useState("");
  const weekday = /^\d{4}-\d{2}-\d{2}$/.test(date) ? weekdayOf(date) : null;
  const [overrides, setOverrides] = useState<{ groupOverride1?: string; groupOverride2?: string }>({});

  // Read the saved register after the first render (localStorage only exists in the browser).
  useEffect(() => {
    setDate(addDays(factoryNow().date, 1));
  }, []);

  // The form as it was when the plan on screen was made, so the PDF always matches the screen
  // even if the user changes a field afterwards.
  const shownForm = useRef<FormData | null>(null);

  async function send(format: "json" | "pdf", extra?: typeof overrides) {
    const data = format === "pdf" && shownForm.current ? new FormData() : new FormData(formRef.current!);
    if (format === "pdf" && shownForm.current) for (const [k, v] of shownForm.current) data.append(k, v);
    data.set("lang", lang);
    data.set("format", format);
    data.set("settings", JSON.stringify(readSettings())); // capacity, adjustments, moves: kept in this browser, validated by the server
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
    setErrorLink(null);
    try {
      const res = await fetch("/api/trial/plan", { method: "POST", body: data });
      if (!res.ok) {
        // 413 comes from Vercel itself (request too large), not as JSON from our code.
        const body = res.status === 413 ? { error: "too_large" } : await res.json().catch(() => ({ error: "unreadable" }));
        if (res.status === 422 && Array.isArray(body.errors) && body.errors.length > 0) {
          const errs = body.errors as { id?: string; field?: string; path?: string; code: string }[];
          if (errs.some((e) => typeof e.path === "string")) {
            // Invalid SETTINGS (capacity, adjustments ...): they carry a path, not a register row.
            const list = errs.slice(0, 5).map((e) => `${describeSettingsPath(e.path ?? "", tr)}: ${tr.setErrorCodes[e.code] ?? tr.setErrorCodes.invalid}`).join("; ");
            setError(`${tr.setErrorsTitle} ${list}`);
            setErrorLink("/capacity");
          } else {
            // The register kept in this browser has invalid cells: say which ones.
            const list = errs.slice(0, 5)
              .map((e) => `${e.id || "–"} · ${tr.regCols[e.field ?? ""] ?? e.field ?? ""}: ${tr.valErrors[e.code] ?? tr.valErrors.invalid}`).join("; ");
            setError(`${tr.regPlanErrors} ${list}`);
            setErrorLink("/register");
          }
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
        rememberProducts(next.products);
        try { sessionStorage.setItem(LAST_SHIFTS_KEY, JSON.stringify({ date: next.date ?? date, shifts: next.shifts ?? [] })); } catch { /* ignore */ } // so the register page has a row for every product on the sheet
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
            <input type="date" name="date" value={date} onChange={(e) => setDate(e.target.value)} aria-describedby="daypicker-hint" />
          </label>
          <p className="weekday-readout">
            <span className="muted small">{tr.dayPickerWeekday}</span>{" "}
            <strong data-testid="weekday">{weekday === null ? "–" : tr.weekdays[weekday]}</strong>
          </p>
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

      {error && <div className="alert error" role="alert">{error}{errorLink && <> <a href={errorLink}>{errorLink === "/capacity" ? tr.navCapacity : tr.navRegister}</a></>}</div>}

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
          <PlanView
            lines={plan.shifts && plan.shifts.length > 0 ? [] : plan.lines.map((l) => ({ ...l, items: l.items.map((i) => ({ ...i, explanation: explainPlanItem(i, Number(shownForm.current?.get("lookahead") ?? 1), lang) })) }))}
            totalCartons={plan.totalCartons}
            problems={plan.problems}
            ruleText={plan.ruleText}
            labels={tr}
          />
          {plan.shifts && plan.shifts.length > 0 && (
            <ShiftPlan
              shifts={plan.shifts}
              labels={tr}
              busy={busy}
              badges={adjustmentBadges(plan)}
              onMove={(item, to) => { const d = plan.date ?? date; const cur = readSettings(); writeSettings({ ...cur, shiftMoves: [...cur.shiftMoves.filter((m) => !(m.date === d && m.productId === item.id)), { date: d, productId: item.id, shift: to }] }); void send("json"); }}
              onReorder={(line, shift, order) => { const d = plan.date ?? date; const cur = readSettings(); writeSettings({ ...cur, allergenOrderOverrides: [...cur.allergenOrderOverrides.filter((o) => !(o.date === d && o.line === line && o.shift === shift)), { date: d, line, shift, order }] }); void send("json"); }}
            />
          )}
          {plan.needsManualAdd && <NeedsManualAdd items={plan.needsManualAdd} labels={tr} />}
        </section>
      )}

      <p className="small"><a href="/register">{tr.navRegister}</a></p>
    </>
  );
}
