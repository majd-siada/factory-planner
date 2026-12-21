"use client";
// Trial mode: no database, so the register lives in this browser (localStorage) and
// uses the same validators as the server.
import { useEffect, useState } from "react";
import type { TrialLabels } from "@/lib/i18n";
import { validateCell } from "@/lib/register-validation";
import { specFromName } from "@/lib/products";
import type { RegisterRow } from "@/lib/register-types";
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
/** The shape POST /api/trial/plan expects: { articleNo: info }. Seeded names with digits are left out (never validated). */
export function trialRegisterMap(rows: RegisterRow[]): Record<string, Omit<RegisterRow, "id">> {
  const map: Record<string, Omit<RegisterRow, "id">> = {};
  for (const { id, ...info } of rows) {
    const clean: Record<string, unknown> = { ...info };
    if (!validateCell("name", info.name).ok) delete clean.name;
    map[id] = clean as Omit<RegisterRow, "id">;
  }
  return map;
}
export function writeTrialRegister(rows: RegisterRow[]) {
  try { localStorage.setItem(TRIAL_REGISTER_KEY, JSON.stringify(rows)); } catch { /* storage blocked: keep working in memory */ }
}

/** Products on the latest uploaded sheet, so the register page has a row for each (also those not yet saved). */
export function rememberProducts(products: { id: string; name: string }[]) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(products.slice(0, 2000))); } catch { /* ignore */ }
}
/** A row from a sheet product: the pack size moves to `spec`, so the name has no digits (sheet names are never validated). */
export function seedRow(id: string, sheetName: string): RegisterRow {
  const spec = specFromName(sheetName);
  if (!spec) return { id, name: sheetName };
  const stripped = sheetName.replace(/\d+(?:[.,]\d+)?\s*k?g\s*x\s*\d+|\d+\s*x\s*\d+(?:[.,]\d+)?\s*k?g|\d+(?:[.,]\d+)?\s*k?g\b/i, "").replace(/\s+/g, " ").trim();
  return /\d/.test(stripped) || !stripped ? { id, name: sheetName, spec } : { id, name: stripped, spec };
}
function readSeen(): RegisterRow[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((p) => p && typeof p.id === "string" && typeof p.name === "string").map((p) => seedRow(p.id, p.name)) : [];
  } catch { return []; }
}

export function TrialRegister({ tr }: { tr: TrialLabels }) {
  const [rows, setRows] = useState<RegisterRow[] | null>(null);
  useEffect(() => {
    const saved = readTrialRegister();
    const have = new Set(saved.map((r) => r.id));
    setRows([...saved, ...readSeen().filter((r) => !have.has(r.id))]);
  }, []);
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
  const persistAdd: PersistAdd = async (all) => {
    setRows(all);
    writeTrialRegister(all);
    return null;
  };
  return <RegisterEditor initialRows={rows} tr={tr} persist={persist} persistAdd={persistAdd} />;
}
