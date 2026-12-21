"use client";
// Trial mode: no database, so the register lives in this browser (localStorage) and
// uses the same validators as the server.
import { useEffect, useState } from "react";
import type { TrialLabels } from "@/lib/i18n";
import { validateRows } from "@/lib/register-validation";
import type { RegisterRow } from "@/lib/register-types";
import { RegisterEditor, type Persist } from "./register-editor";

const SEEN_KEY = "planner.seenProducts.v1";
export const TRIAL_REGISTER_KEY = "planner.register.rows.v2";

export function readTrialRegister(): RegisterRow[] {
  try {
    const { rows, errors } = validateRows(JSON.parse(localStorage.getItem(TRIAL_REGISTER_KEY) ?? "[]"));
    return errors.length ? [] : rows;
  } catch {
    return [];
  }
}
export function writeTrialRegister(rows: RegisterRow[]) {
  try { localStorage.setItem(TRIAL_REGISTER_KEY, JSON.stringify(rows)); } catch { /* storage blocked: keep working in memory */ }
}

/** Products on the latest uploaded sheet, so the register page has a row for each (also those not yet saved). */
export function rememberProducts(products: { id: string; name: string }[]) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(products.slice(0, 2000))); } catch { /* ignore */ }
}
function readSeen(): RegisterRow[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((p) => p && typeof p.id === "string" && typeof p.name === "string").map((p) => ({ id: p.id, name: p.name })) : [];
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
    const { errors } = validateRows(next);
    if (errors.length) return errors;
    setRows(next);
    writeTrialRegister(next);
    return null;
  };
  return <RegisterEditor initialRows={rows} tr={tr} persist={persist} />;
}
