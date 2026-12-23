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
import { SegmentedSwitch } from "../components/SegmentedSwitch";
import { useSettings } from "../settings-store";
import type { ProductionType } from "@/lib/stock-build-types";
import { DataGrid, type GridColumn, type GridRow } from "./data-grid";

// Order of the columns: the six the planner asked for first, then the rest.
const COLUMN_ORDER: RegisterField[] = ["name", "id", "cartonCount", "allergen", "reserve", "group", "line", "productionType", "buildDays", "fridayTarget", "spec", "brand", "marking", "unit", "kgPerCarton", "flexible"];
const NUMERIC: RegisterField[] = ["cartonCount", "reserve", "kgPerCarton", "buildDays", "fridayTarget"];

export type Persist = (id: string, field: RegisterField, value: unknown) => Promise<RegisterError[] | null>;

export type PersistAdd = (row: RegisterRow, all: RegisterRow[]) => Promise<RegisterError[] | null>;

export function RegisterEditor({ initialRows, tr, persist, persistAdd }: { initialRows: RegisterRow[]; tr: TrialLabels; persist: Persist; persistAdd?: PersistAdd }) {
  const [rows, setRows] = useState<RegisterRow[]>(initialRows);
  const [settings] = useSettings();
  const [typeFilter, setTypeFilter] = useState<"all" | ProductionType | "none">("all");
  const typeLabel = (t: ProductionType) => (t === "stock" ? tr.sbTypeStock : tr.sbTypeOrder);
  const learnedOf = useMemo(() => new Map((settings.learned?.products ?? []).map((p) => [p.id, p])), [settings.learned]);
  /** The text typed in a cell -> the value the register stores (type label -> code, Friday % -> share, build days whole 1-10). */
  const check = (field: RegisterField, raw: string): { ok: true; value: unknown } | { ok: false; code: string } => {
    const text = raw.trim();
    if (field === "productionType") {
      const hit = (["stock", "order"] as const).find((t) => text.toLowerCase() === typeLabel(t).toLowerCase() || text === t);
      return validateCell(field, text === "" ? "" : hit ?? "?");
    }
    if (field === "buildDays" && text !== "") { const n = Number(text.replace(",", ".")); if (!Number.isFinite(n) || n < 1 || n > 10 || !Number.isInteger(n * 2)) return { ok: false, code: "sbBuildDays" }; }
    if (field === "fridayTarget" && text !== "") {
      const n = Number(text.replace(",", "."));
      if (!Number.isFinite(n) || n < 0 || n > 150) return { ok: false, code: "sbFriday" };
      return validateCell(field, String(n / 100));
    }
    return validateCell(field, raw);
  };
  /** A stored value as shown in the cell. */
  const shown = (r: RegisterRow, f: RegisterField) => (f === "productionType" ? (r.productionType ? typeLabel(r.productionType) : undefined) : f === "fridayTarget" ? (r.fridayTarget !== undefined ? Math.round(r.fridayTarget * 100) : undefined) : r[f]);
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

  const message = (code: string, field?: string) => (code === "sbBuildDays" ? tr.sbErrBuildDays : code === "sbFriday" ? tr.sbErrFriday : field === "kgPerCarton" && (code === "negative" || code === "invalid") ? tr.valErrors.range : tr.valErrors[code] ?? tr.valErrors.invalid);
  const groupNames = useMemo(() => [...new Set(rows.map((r) => r.group).filter((g): g is string => !!g))], [rows]);

  const columns: GridColumn[] = COLUMN_ORDER.map((f) => ({
    key: f,
    label: tr.regCols[f] ?? f,
    kind: f === "flexible" ? "checkbox" : NUMERIC.includes(f) ? "number" : "text",
    width: f === "name" ? "18em" : f === "id" ? "8em" : undefined,
    readOnly: f === "id", // the article number is the row key and cannot be changed
    align: f === "reserve" || f === "cartonCount" ? "num" : undefined,
    list: f === "productionType" ? [tr.sbTypeStock, tr.sbTypeOrder] : f === "group" ? groupNames : f === "line" ? ["1", "2", "3", "4", "5"] : f === "unit" ? ["dfp", "kg"] : f === "marking" ? ["Konventionell", "EKO"] : undefined,
  }));

  // Effective type: the user's value, else the learned suggestion (assumed).
  const effectiveType = (r: RegisterRow): ProductionType | undefined => r.productionType ?? learnedOf.get(r.id)?.productionType?.value ?? undefined;
  const visible = rows.filter((r) => typeFilter === "all" || (typeFilter === "none" ? !effectiveType(r) : effectiveType(r) === typeFilter));
  const gridRows: GridRow[] = visible.map((r) => {
    const l = learnedOf.get(r.id);
    const lt = l?.productionType?.value;
    return {
      id: r.id,
      rowLabel: r.name || r.id,
      values: Object.fromEntries(COLUMN_ORDER.map((f) => [f, drafts[`${r.id}:${f}`] ?? shown(r, f)])),
      placeholders: {
        ...(lt ? { productionType: typeLabel(lt) } : {}),
        ...(l?.buildDays?.value != null ? { buildDays: String(l.buildDays.value) } : {}),
        ...(l?.fridayTarget?.value != null ? { fridayTarget: String(Math.round(l.fridayTarget.value * 100)) } : {}),
      },
    };
  });

  function onChange(id: string, key: string, value: string | boolean) {
    const field = key as RegisterField;
    setDrafts((d) => ({ ...d, [`${id}:${field}`]: value }));
    if (typeof value === "string") {
      const v = check(field, value);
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
      const v = check(field, draft);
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
      {rows.length > 0 && (
        <div className="lh-toolbar">
          <SegmentedSwitch name="reg-type" label={tr.sbFilterType} value={typeFilter} onChange={(v) => setTypeFilter(v as typeof typeFilter)}
            options={[{ id: "all", label: tr.sbAll }, { id: "stock", label: tr.sbTypeStock }, { id: "order", label: tr.sbTypeOrder }, { id: "none", label: tr.sbTypeNone }]} />
          <span className="muted small">{tr.sbFilterType}</span>
        </div>
      )}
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
      <InfoNote>{tr.sbAssumedHint}</InfoNote>
      <InfoNote>{tr.regIntro}</InfoNote>
      <InfoNote>{tr.regCartonNote}</InfoNote>
      <InfoNote>{tr.regGroupHelp}</InfoNote>
      <p className="small" role="status" aria-live="polite">
        {status === "saving" ? tr.regSaving : status === "saved" ? tr.regSaved : status === "failed" ? tr.regSaveFailed : ""}
      </p>
    </>
  );
}
