"use client";
// Trial mode: no database, so the register lives in this browser (localStorage) and
// uses the same validators as the server.
import { useEffect, useState } from "react";
import type { TrialLabels } from "@/lib/i18n";
import { validateCell } from "@/lib/register-validation";
import { seedRowFromSheet } from "@/lib/register-seed";
import type { RegisterRow } from "@/lib/register-types";
import { readSettings } from "../settings-store";
import { RegisterEditor, type Persist, type PersistAdd } from "./register-editor";

const SEEN_KEY = "planner.seenProducts.v1";
export const TRIAL_REGISTER_KEY = "planner.register.rows.v2";

export function readTrialRegister(): RegisterRow[] {
  try {
    const raw = JSON.parse(localStorage.getItem(TRIAL_REGISTER_KEY) ?? "[]");
    return Array.isArray(raw) ? (raw as RegisterRow[]).filter((r) => r && typeof r.id === "string" && typeof r.name === "string") : [];
  } catch {
    return [];
  }
}
export function writeTrialRegister(rows: RegisterRow[]) {
  try { localStorage.setItem(TRIAL_REGISTER_KEY, JSON.stringify(rows)); } catch { /* storage blocked: keep working in memory */ }
}

/** Products on the latest uploaded sheet, so the register page has a row for each (also those not yet saved). */
export function rememberProducts(products: { id: string; name: string }[]) {
  if (products.length === 0) return; // a sheet-less date must not wipe the product list
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(products.slice(0, 2000))); } catch { /* ignore */ }
}
function readSeen(): RegisterRow[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((p) => p && typeof p.id === "string" && typeof p.name === "string").map((p) => seedRowFromSheet(p.id, p.name)) : [];
  } catch { return []; }
}

const CHANGED = "planner:register-changed";
/** Set one value in this browser's register (e.g. accepting a learned production type) and tell the open register to reload. */
export function setRegisterValue(base: RegisterRow, field: "productionType", value: "stock" | "order") {
  const saved = readTrialRegister();
  const next = saved.some((r) => r.id === base.id) ? saved.map((r) => (r.id === base.id ? { ...r, [field]: value } : r)) : [...saved, { ...base, [field]: value } as RegisterRow];
  writeTrialRegister(next);
  window.dispatchEvent(new Event(CHANGED));
}

export function TrialRegister({ tr }: { tr: TrialLabels }) {
  const [rows, setRows] = useState<RegisterRow[] | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const again = () => setVersion((v) => v + 1);
    window.addEventListener(CHANGED, again);
    return () => window.removeEventListener(CHANGED, again);
  }, []);
  useEffect(() => {
    const saved = readTrialRegister();
    const have = new Set(saved.map((r) => r.id));
    const seen = readSeen().filter((r) => !have.has(r.id));
    seen.forEach((r) => have.add(r.id));
    // Products learned from the history fill the register without typing (full name, article number, suggested line, spec).
    const fromHistory: RegisterRow[] = (readSettings().learned?.products ?? []).filter((p) => !have.has(p.id)).map((p) => ({
      id: p.id, name: p.name,
      ...(p.line.value !== null ? { line: p.line.value } : {}),
      ...(p.spec ? { spec: p.spec } : {}),
      ...(p.kgPerCarton ? { kgPerCarton: p.kgPerCarton } : {}),
    }));
    setRows([...saved, ...seen, ...fromHistory]);
  }, [version]);
  if (rows === null) return null;

  const persist: Persist = async (id, field, value) => {
    const next = rows.map((r) => (r.id === id ? { ...r, [field]: value } : r));
    // Only the edited cell is checked: rows seeded from the sheet keep names the rules would reject.
    const cell = validateCell(field, value);
    if (!cell.ok) return [{ id, field, code: cell.code }];
    setRows(next);
    writeTrialRegister(next);
    return null;
  };
  const persistAdd: PersistAdd = async (_row, all) => {
    setRows(all);
    writeTrialRegister(all);
    return null;
  };
  return <RegisterEditor key={version} initialRows={rows} tr={tr} persist={persist} persistAdd={persistAdd} />;
}
