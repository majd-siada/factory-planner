"use client";
// The latest plan of this browser session, shared by the Weekly workbook, Production lines, Capacity,
// Overview and Floor printout pages.
//  - Trial mode: the uploaded file (IndexedDB) and the form values are kept so any page can re-plan
//    after a setting changes and the printout can ask for the PDF. Nothing is stored on the server.
//  - Normal mode: the server holds the order source; pages ask POST /api/plan with the browser's settings.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { TrialLabels } from "@/lib/i18n";
import { MAX_UPLOAD_BYTES } from "@/lib/limits";
import type { SettingsError } from "@/lib/settings-types";
import type { PlanFailure, PlanResponse } from "./plan-types";
import { describeSettingsErrors } from "./settings-errors";
import { readTrialRegister, rememberProducts } from "./register/trial-register";
import { readSettings, useSettings } from "./settings-store";

const PLAN_KEY = "planner.lastPlan.v2";
const FORM_KEY = "planner.lastForm.v2";
export const DEFAULT_FIELDS = { lookahead: "1", basis: "suggestion" };
export type PlanFields = Record<string, string>; // date, lookahead, basis, groupOverride1/2

// ---- the stored plan (sessionStorage) ----
const listeners = new Set<() => void>();
let cache: { raw: string | null; plan: PlanResponse | null } = { raw: null, plan: null };
function readPlan(): PlanResponse | null {
  let raw: string | null = null;
  try { raw = sessionStorage.getItem(PLAN_KEY); } catch { /* blocked */ }
  if (raw === cache.raw) return cache.plan;
  let plan: PlanResponse | null = null;
  try { plan = raw ? (JSON.parse(raw) as { plan: PlanResponse }).plan : null; } catch { /* unreadable */ }
  cache = { raw, plan };
  return plan;
}
function storePlan(plan: PlanResponse, settingsKey: string) {
  const raw = JSON.stringify({ plan, settingsKey });
  try { sessionStorage.setItem(PLAN_KEY, raw); } catch { /* too big or blocked: keep in memory */ }
  cache = { raw, plan };
  listeners.forEach((l) => l());
}
export function storedSettingsKey(): string | null {
  try { return (JSON.parse(sessionStorage.getItem(PLAN_KEY) ?? "null") as { settingsKey?: string } | null)?.settingsKey ?? null; } catch { return null; }
}
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
export const useStoredPlan = () => useSyncExternalStore(subscribe, readPlan, () => null);
export function readStoredFields(): PlanFields | null {
  try { return JSON.parse(sessionStorage.getItem(FORM_KEY) ?? "null") as PlanFields | null; } catch { return null; }
}

// ---- the uploaded file (IndexedDB, because sessionStorage is too small for a workbook) ----
const DB = "planner-session";
function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("files");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function saveFile(file: File): Promise<void> {
  try {
    const db = await idb();
    await new Promise<void>((resolve, reject) => { const tx = db.transaction("files", "readwrite"); tx.objectStore("files").put({ blob: file, name: file.name }, "workbook"); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
  } catch { /* private window: the file is not kept */ }
}
export async function loadFile(): Promise<File | null> {
  try {
    const db = await idb();
    return await new Promise((resolve) => {
      const r = db.transaction("files").objectStore("files").get("workbook");
      r.onsuccess = () => resolve(r.result ? new File([r.result.blob as Blob], r.result.name as string, { type: (r.result.blob as Blob).type }) : null);
      r.onerror = () => resolve(null);
    });
  } catch { return null; }
}
export const hasStoredFile = async () => (await loadFile()) !== null;

// ---- running a trial plan ----
export interface RunResult { plan?: PlanResponse; error?: PlanFailure }

async function failureFrom(res: Response, tr: TrialLabels): Promise<PlanFailure> {
  const body = res.status === 413 ? { error: "too_large" } : await res.json().catch(() => ({ error: "unreadable" }));
  if (res.status === 422 && Array.isArray(body.errors) && body.errors.length > 0) {
    const errs = body.errors as { id?: string; field?: string; path?: string; code: string }[];
    if (errs.some((e) => typeof e.path === "string")) return { message: describeSettingsErrors(errs.map((e) => ({ path: e.path ?? "", code: e.code as SettingsError["code"] })), tr), link: "/capacity" };
    const list = errs.slice(0, 5).map((e) => `${e.id || "–"} · ${tr.regCols[e.field ?? ""] ?? e.field ?? ""}: ${tr.valErrors[e.code] ?? tr.valErrors.invalid}`).join("; ");
    return { message: `${tr.regPlanErrors} ${list}`, link: "/register" };
  }
  return { message: tr.uploadErrors[body.error] ?? tr.uploadErrors.unreadable };
}

function buildForm(file: File, fields: PlanFields, lang: string, settingsJson: string): FormData {
  const data = new FormData();
  data.set("file", file);
  for (const [k, v] of Object.entries(fields)) if (v) data.set(k, v);
  data.set("lang", lang);
  data.set("settings", settingsJson);
  data.set("register", JSON.stringify(readTrialRegister()));
  return data;
}

/** Make (or remake) the trial plan. `file` is the newly chosen workbook; without it the stored one is used. */
export async function runTrialPlan({ file, fields, lang, tr }: { file?: File | null; fields: PlanFields; lang: string; tr: TrialLabels }): Promise<RunResult> {
  const f = file ?? (await loadFile());
  if (!f) return { error: { message: tr.uploadErrors.no_file } };
  if (f.size > MAX_UPLOAD_BYTES) return { error: { message: tr.uploadErrors.too_large } };
  const settingsJson = JSON.stringify(readSettings());
  try {
    const res = await fetch("/api/trial/plan", { method: "POST", body: buildForm(f, fields, lang, settingsJson) });
    if (!res.ok) return { error: await failureFrom(res, tr) };
    const plan = (await res.json()) as PlanResponse;
    if (file) await saveFile(file);
    try { sessionStorage.setItem(FORM_KEY, JSON.stringify(fields)); } catch { /* ignore */ }
    if (plan.products.length > 0) rememberProducts(plan.products);
    storePlan(plan, settingsJson);
    return { plan };
  } catch {
    return { error: { message: tr.uploadErrors.unreadable } };
  }
}

/** The PlayPlan PDF of the plan on screen (trial): the stored workbook with the settings the plan was made with. */
export async function downloadTrialPdf({ lang, tr }: { lang: string; tr: TrialLabels }): Promise<PlanFailure | null> {
  const f = await loadFile();
  const fields = readStoredFields();
  if (!f || !fields) return { message: tr.uploadErrors.no_file };
  const settingsJson = storedSettingsKey() ?? JSON.stringify(readSettings());
  const data = buildForm(f, fields, lang, settingsJson);
  data.set("format", "pdf");
  try {
    const res = await fetch("/api/trial/plan", { method: "POST", body: data });
    if (!res.ok) return await failureFrom(res, tr);
    saveBlob(await res.blob(), /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "Plan.pdf");
    return null;
  } catch { return { message: tr.uploadErrors.unreadable }; }
}

export async function downloadLivePdf({ lang, date, tr }: { lang: string; date: string; tr: TrialLabels }): Promise<PlanFailure | null> {
  try {
    const res = await fetch("/api/plan?format=pdf", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date, lang, settings: readSettings() }) });
    if (!res.ok) return await failureFrom(res, tr);
    saveBlob(await res.blob(), /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "Plan.pdf");
    return null;
  } catch { return { message: tr.uploadErrors.unreadable }; }
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}

// ---- one hook for every page ----
export interface PlanSource {
  plan: PlanResponse | null;
  busy: boolean;
  error: PlanFailure | null;
  /** Trial without an uploaded workbook yet. */
  empty: boolean;
  /** Make the plan again, optionally with extra fields (group overrides). */
  replan: (extra?: PlanFields) => Promise<void>;
}

/**
 * trial: the stored plan; remade automatically when the settings changed since it was made.
 * normal: asks POST /api/plan (stateless) for `date` with the browser's settings.
 */
export function usePlanSource({ trial, lang, date, tr, enabled = true }: { trial: boolean; lang: string; date?: string; tr: TrialLabels; enabled?: boolean }): PlanSource {
  const [settings] = useSettings();
  const settingsKey = JSON.stringify(settings);
  const stored = useStoredPlan();
  const [livePlan, setLivePlan] = useState<PlanResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<PlanFailure | null>(null);
  const [fileKnown, setFileKnown] = useState<boolean | null>(null);
  const extraRef = useRef<PlanFields>({});

  const replan = useCallback(async (extra?: PlanFields) => {
    if (extra) extraRef.current = { ...extraRef.current, ...extra };
    setBusy(true); setError(null);
    if (trial) {
      const fields = { ...DEFAULT_FIELDS, ...(readStoredFields() ?? {}), ...extraRef.current };
      const r = await runTrialPlan({ fields, lang, tr });
      if (r.error) setError(r.error);
    } else {
      try {
        const res = await fetch("/api/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date, lang, settings: readSettings(), groupOverride1: extraRef.current.groupOverride1, groupOverride2: extraRef.current.groupOverride2 }) });
        if (res.ok) setLivePlan((await res.json()) as PlanResponse); else setError(await failureFrom(res, tr));
      } catch { setError({ message: tr.uploadErrors.unreadable }); }
    }
    setBusy(false);
  }, [trial, lang, date, tr]);

  useEffect(() => {
    if (trial) { void hasStoredFile().then(setFileKnown); return; }
    if (enabled) void replan(); // normal mode without a stored run: no plan is shown (one source of truth with the workbook page)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trial, lang, date, settingsKey, enabled]);

  // Trial: the settings changed after the plan was made -> make it again from the stored workbook.
  useEffect(() => {
    if (!trial || !stored || fileKnown !== true) return;
    const was = storedSettingsKey();
    if (was !== null && was !== settingsKey) void replan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trial, settingsKey, fileKnown, stored]);

  return { plan: trial ? stored : enabled ? livePlan : null, busy, error, empty: (trial && !stored) || (!trial && !enabled), replan };
}
