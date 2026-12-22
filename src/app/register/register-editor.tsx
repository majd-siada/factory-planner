"use client";
// The product register grid. Validation uses the same pure function as the server
// (src/lib/register-validation.ts); the server repeats it and answers 422 if a
// value is still wrong. `persist` decides where a valid cell is saved: the server
// (PATCH /api/register/{id}) in normal mode, or this browser in trial mode.
import { useMemo, useState } from "react";
import type { TrialLabels } from "@/lib/i18n";
import { validateCell } from "@/lib/register-validation";
import type { RegisterError, RegisterField, RegisterRow } from "@/lib/register-types";
import { InfoNote } from "../components/InfoNote";
import { DataGrid, type GridColumn, type GridRow } from "./data-grid";

// Order of the columns: the six the planner asked for first, then the rest.
const COLUMN_ORDER: RegisterField[] = ["name", "id", "cartonCount", "allergen", "reserve", "group", "line", "spec", "brand", "marking", "unit", "kgPerCarton", "flexible"];
const NUMERIC: RegisterField[] = ["cartonCount", "reserve", "kgPerCarton"];

export type Persist = (id: string, field: RegisterField, value: unknown) => Promise<RegisterError[] | null>;

export type PersistAdd = (row: RegisterRow, all: RegisterRow[]) => Promise<RegisterError[] | null>;

export function RegisterEditor({ initialRows, tr, persist, persistAdd }: { initialRows: RegisterRow[]; tr: TrialLabels; persist: Persist; persistAdd?: PersistAdd }) {
  const [rows, setRows] = useState<RegisterRow[]>(initialRows);
  const [drafts, setDrafts] = useState<Record<string, string | boolean>>({}); // text being edited, `${id}:${field}`
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "failed">("idle");

  const [newName, setNewName] = useState("");
  const [newId, setNewId] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  async function addProduct(e: React.FormEvent) {
    e.preventDefault();
    const n = validateCell("name", newName);
    const i = validateCell("id", newId);
    if (!n.ok || !i.ok) { setAddError(message(!n.ok ? n.code : (i as { code: string }).code)); return; }
    if (rows.some((r) => r.id === i.value)) { setAddError(message("invalid")); return; }
    const next = [...rows, { id: String(i.value), name: String(n.value) } as RegisterRow];
    setStatus("saving");
    const errs = await persistAdd!({ id: String(i.value), name: String(n.value) } as RegisterRow, next).catch(() => [{ id: String(i.value), field: "id", code: "invalid" } as RegisterError]);
    if (errs && errs.length > 0) { setAddError(message(errs[0].code)); setStatus("failed"); return; }
    setRows(next); setNewName(""); setNewId(""); setAddError(null); setStatus("saved");
  }

  const message = (code: string, field?: string) => (field === "kgPerCarton" && (code === "negative" || code === "invalid") ? tr.valErrors.range : tr.valErrors[code] ?? tr.valErrors.invalid);
  const groupNames = useMemo(() => [...new Set(rows.map((r) => r.group).filter((g): g is string => !!g))], [rows]);

  const columns: GridColumn[] = COLUMN_ORDER.map((f) => ({
    key: f,
    label: tr.regCols[f] ?? f,
    kind: f === "flexible" ? "checkbox" : NUMERIC.includes(f) ? "number" : "text",
    width: f === "name" ? "18em" : f === "id" ? "8em" : undefined,
    readOnly: f === "id", // the article number is the row key and cannot be changed
    align: f === "reserve" || f === "cartonCount" ? "num" : undefined,
    list: f === "group" ? groupNames : f === "line" ? ["1", "2", "3", "4", "5"] : f === "unit" ? ["dfp", "kg"] : f === "marking" ? ["Konventionell", "EKO"] : undefined,
  }));

  const gridRows: GridRow[] = rows.map((r) => ({
    id: r.id,
    rowLabel: r.name || r.id,
    values: Object.fromEntries(COLUMN_ORDER.map((f) => [f, drafts[`${r.id}:${f}`] ?? r[f]])),
  }));

  function onChange(id: string, key: string, value: string | boolean) {
    const field = key as RegisterField;
    setDrafts((d) => ({ ...d, [`${id}:${field}`]: value }));
    if (typeof value === "string") {
      const v = validateCell(field, value);
      setErrors((e) => {
        const next = { ...e };
        if (v.ok) delete next[`${id}:${field}`]; else next[`${id}:${field}`] = message(v.code, field);
        return next;
      });
    }
  }

  async function onCommit(id: string, key: string) {
    const field = key as RegisterField;
    const k = `${id}:${field}`;
    const draft = drafts[k];
    if (draft === undefined) return; // nothing changed
    let value: unknown = draft;
    if (typeof draft === "string") {
      const v = validateCell(field, draft);
      if (!v.ok) return; // stays highlighted; nothing is sent
      value = v.value;
    }
    setStatus("saving");
    const errs = await persist(id, field, value).catch(() => [{ id, field, code: "invalid" } as RegisterError]);
    if (errs && errs.length > 0) {
      setErrors((e) => ({ ...e, ...Object.fromEntries(errs.map((x) => [`${x.id}:${x.field}`, message(x.code, x.field)])) }));
      setStatus("failed");
      return;
    }
    setRows((rs) => rs.map((r) => (r.id === id ? ({ ...r, [field]: value } as RegisterRow) : r)));
    // Changing the article number changes the row key: carry the row's other drafts and errors over.
    const renamed = field === "id" && typeof value === "string" && value !== id;
    setDrafts((d) => {
      const n: Record<string, string | boolean> = {};
      for (const [dk, dv] of Object.entries(d)) {
        if (dk === k) continue;
        n[renamed && dk.startsWith(`${id}:`) ? `${value}:${dk.slice(id.length + 1)}` : dk] = dv;
      }
      return n;
    });
    if (renamed) setErrors((e) => Object.fromEntries(Object.entries(e).map(([ek, ev]) => [ek.startsWith(`${id}:`) ? `${value}:${ek.slice(id.length + 1)}` : ek, ev])));
    setStatus("saved");
  }

  const reserveTotal = rows.reduce((a, r) => a + (r.reserve ?? 0), 0); // saved values only

  return (
    <>
      {rows.length === 0 ? <p>{tr.regEmpty}</p> : (
        <DataGrid
          idPrefix="reg"
          caption={tr.regTitle}
          suffix={tr.scrollTable}
          columns={columns}
          rows={gridRows}
          errors={errors}
          onChange={onChange}
          onCommit={(id, key) => void onCommit(id, key)}
          footer={{ name: tr.regTotal, reserve: reserveTotal }}
        />
      )}
      {persistAdd && (
        <form onSubmit={addProduct} className="card add-product" aria-label={tr.regAddProduct}>
          <label>{tr.regNewName}<input value={newName} onChange={(e) => setNewName(e.target.value)} aria-invalid={addError ? true : undefined} aria-describedby={addError ? "add-err" : undefined} required /></label>
          <label>{tr.regNewId}<input value={newId} inputMode="numeric" onChange={(e) => setNewId(e.target.value)} required /></label>
          <button type="submit">{tr.regAddProduct}</button>
          {addError && <span id="add-err" className="cell-msg" role="alert">{addError}</span>}
        </form>
      )}
      <InfoNote>{tr.regIntro}</InfoNote>
      <InfoNote>{tr.regCartonNote}</InfoNote>
      <InfoNote>{tr.regGroupHelp}</InfoNote>
      <p className="small" role="status" aria-live="polite">
        {status === "saving" ? tr.regSaving : status === "saved" ? tr.regSaved : status === "failed" ? tr.regSaveFailed : ""}
      </p>
    </>
  );
}
