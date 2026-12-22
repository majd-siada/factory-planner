"use client";
// Weekly workbook (trial): 1 choose the workbook, 2 check the columns, 3 review and import.
// Column detection is automatic (by header). Warnings never block the plan.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { Lang, TrialLabels } from "@/lib/i18n";
import { addDays, factoryNow, isoWeek, weekdayOf } from "@/lib/dates";
import { Chip } from "../components/Chip";
import { InfoNote } from "../components/InfoNote";
import { KpiTile } from "../components/KpiTile";
import { PageHeader } from "../components/PageHeader";
import { Stepper } from "../components/Stepper";
import { IconBox, IconCheck, IconAlert } from "../components/icons";
import { DEFAULT_FIELDS, readStoredFields, runTrialPlan, useStoredPlan } from "../plan-session";
import { ColumnMapper } from "./column-mapper";
import type { PlanFailure } from "../plan-types";

export function WorkbookTrial({ tr, lang }: { tr: TrialLabels; lang: Lang }) {
  const plan = useStoredPlan();
  const formRef = useRef<HTMLFormElement>(null);
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<PlanFailure | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  useEffect(() => setDate(addDays(factoryNow().date, 1)), []);
  const weekday = /^\d{4}-\d{2}-\d{2}$/.test(date) ? weekdayOf(date) : null;
  const week = plan?.week ?? (date ? isoWeek(date) : isoWeek(factoryNow().date));

  /** Make the plan from the form as it is now. Choosing a file already does this, so step 2 shows what was detected. */
  async function run(form: HTMLFormElement) {
    const f = new FormData(form);
    const file = f.get("file");
    setBusy(true); setError(null);
    const r = await runTrialPlan({
      file: file instanceof File && file.size > 0 ? file : null,
      fields: { date: String(f.get("date") ?? ""), lookahead: String(f.get("lookahead") ?? DEFAULT_FIELDS.lookahead), basis: String(f.get("basis") ?? DEFAULT_FIELDS.basis) },
      lang, tr,
    });
    if (r.error) setError(r.error);
    setBusy(false);
  }
  const submit = (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); void run(e.currentTarget); };

  const step = plan ? 3 : fileName ? 2 : 1;
  const problems = plan?.problems ?? [];
  const sheetMissing = !!plan?.sheet && !plan.sheet.found;
  const detail = plan?.problemsDetail ?? [];
  const missingColumns = [...new Set(detail.flatMap((p) => (p.kind === "header_missing" ? [p.column] : [])))];
  const missingSheet = (detail.find((p) => p.kind === "header_missing") as { sheet?: string } | undefined)?.sheet ?? plan?.sheet?.name ?? "";
  const mappedFields = (() => { try { return Object.keys(JSON.parse(readStoredFields()?.columnMap ?? "{}")); } catch { return []; } })();
  const invalidValues = detail.filter((p) => p.kind === "invalid_number").length;
  const flags = (plan?.registerCheck?.unknown.length ?? 0) + (plan?.registerCheck?.incomplete.length ?? 0);

  return (
    <>
      <PageHeader
        eyebrow={tr.wbEyebrow.replace("{week}", String(week))}
        title={tr.wbTitle}
        subtitle={tr.wbSubtitle}
        status={<Chip tone={plan ? "green" : "neutral"}>{plan ? tr.statusPlanned : tr.statusNone}</Chip>}
      />
      <Stepper steps={tr.wbSteps} current={step} stepWord={tr.wbStepWord} doneWord={tr.wbReady} />

      <section className="card" aria-labelledby="wb1">
        <div className="panel-title"><h2 id="wb1">1. {tr.wbSteps[0]}</h2></div>
        <form ref={formRef} onSubmit={submit}>
          <div className="field-row">
            <label>
              {tr.orderFileLabel}
              <input type="file" name="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required={!plan} onChange={(e) => { const f = e.target.files?.[0]; setFileName(f?.name ?? null); if (f && formRef.current) void run(formRef.current); }} />
            </label>
            <label>
              {tr.dayPicker}
              <input type="date" name="date" value={date} onChange={(e) => setDate(e.target.value)} aria-describedby="wb-date-hint" />
            </label>
            <p className="weekday-readout"><span className="muted small">{tr.dayPickerWeekday}</span> <strong data-testid="weekday">{weekday === null ? "–" : tr.weekdays[weekday]}</strong></p>
            <label>
              {tr.lookahead}
              <select name="lookahead" defaultValue={DEFAULT_FIELDS.lookahead}>{tr.lookaheadOptions.map((label, n) => <option key={n} value={n}>{label}</option>)}</select>
            </label>
            <label>
              {tr.quantityBasis}
              <select name="basis" defaultValue={DEFAULT_FIELDS.basis}>{Object.entries(tr.basisOptions).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select>
            </label>
          </div>
          <p id="wb-date-hint" className="muted small">{tr.dayPickerHint}</p>
          <button type="submit" disabled={busy} aria-busy={busy}>{busy ? tr.working : tr.wbImport}</button>
        </form>
        <p className="muted small">{tr.bpLocalNote}</p>
        <p className="muted small">{tr.trialLinesNote}</p>
        {error && <div className="alert error" role="alert">{error.message}{error.link && <> <Link href={error.link}>{error.link === "/capacity" ? tr.navCapacity : tr.navRegister}</Link></>}</div>}
      </section>

      <section className="card" aria-labelledby="wb2">
        <div className="panel-title">
          <h2 id="wb2">2. {tr.wbSteps[1]}</h2>
          {plan ? (
            <span className="chips">
              {missingColumns.length > 0 && <Chip tone="orange">{tr.wbStateMissing}</Chip>}
              {invalidValues > 0 && <Chip tone="orange">{tr.wbStateInvalid}</Chip>}
              {missingColumns.length === 0 && invalidValues === 0 && <Chip tone={problems.length || sheetMissing ? "orange" : "green"}>{problems.length || sheetMissing ? tr.wbWarnings : tr.wbReady}</Chip>}
            </span>
          ) : <Chip>{tr.wbNoFile}</Chip>}
        </div>
        {plan ? (
          <>
            {plan.sheet && <p>{plan.sheet.found ? tr.wbSheetFound.replace("{sheet}", plan.sheet.name) : tr.wbSheetMissingState.replace("{sheet}", plan.sheet.name)}</p>}
            {missingColumns.length > 0 && <p><strong>{tr.wbMissingColumnsList}</strong> {missingColumns.map((c) => `\u201d${c}\u201d`).join(", ")}</p>}
            <p className="muted small">{problems.length === 0 && !sheetMissing ? tr.wbColumnsOk : tr.wbMissingColumnsNote}</p>
            {mappedFields.length > 0 && <p className="small">{tr.wbMapManual.replace("{fields}", mappedFields.map((f) => tr.wbMapFields[f] ?? f).join(", "))}</p>}
            {missingColumns.length > 0 && (
              <ColumnMapper
                missing={missingColumns} sheet={missingSheet} tr={tr} busy={busy}
                onApply={async (map) => {
                  setBusy(true); setError(null);
                  const r = await runTrialPlan({ fields: { ...DEFAULT_FIELDS, ...(readStoredFields() ?? {}), columnMap: JSON.stringify(map) }, lang, tr });
                  if (r.error) setError(r.error);
                  setBusy(false);
                }}
              />
            )}
            {problems.length > 0 && (
              <>
                <h3>{tr.wbProblemsTitle}</h3>
                <ul>{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
              </>
            )}
          </>
        ) : <p className="muted">{tr.wbNoFile}</p>}
      </section>

      <section className="card" aria-labelledby="wb3">
        <div className="panel-title"><h2 id="wb3">3. {tr.wbSteps[2]}</h2></div>
        {plan ? (
          <>
            <div className="review-grid">
              <KpiTile icon={<IconBox />} label={tr.wbReviewProducts} value={plan.products.length} />
              <KpiTile icon={<IconCheck />} label={tr.wbReviewTotal} value={plan.totalCartons} unit={tr.cartons.toLowerCase()} tone="healthy" />
              <KpiTile icon={<IconAlert />} label={tr.wbReviewRegister} value={flags} tone={flags > 0 ? "risk" : "neutral"} caption={flags > 0 ? <Link href="/register">{tr.navRegister}</Link> : undefined} />
            </div>
            <div className="actions">
              <Link href="/lines" className="btn">{tr.wbOpenLines}</Link>
              <Link href="/printout" className="btn secondary">{tr.navPrintout}</Link>
            </div>
          </>
        ) : <p className="muted">{tr.wbNoFile}</p>}
      </section>
      <InfoNote>{tr.footCartons}</InfoNote>
    </>
  );
}
