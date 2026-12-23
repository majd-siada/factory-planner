// The local engine's work, shared by the Web Worker and the main-thread fallback:
// parse the xlsx, keep the sheets in IndexedDB, and run the plan / key figures / PDF from them.
import type { Cell } from "@/lib/planning";
import { attempt, tryKpiResponse, tryPlanResponse, type EngineResult, type Sheet as EngineSheet } from "@/lib/plan-engine";
import { buildOutlook } from "@/lib/outlook";
import { factoryNow } from "@/lib/dates";
import { tryPlanPdf } from "@/lib/pdf";
import { DEFAULT_LEARN_SETTINGS, type LearnSettings, type LearnedStore, type LearnSummary, type UserValues } from "@/lib/learn-types";
import { applyCalibration, learnFromSheets, mergeLearned } from "@/lib/learn";
import { runBacktest } from "@/lib/backtest";
import { cleanRegister } from "@/lib/plan-engine";
import { loadWorkbook, saveWorkbook } from "./idb";

let cached: EngineSheet[] | null = null; // the parsed sheets stay in memory inside the worker

export interface ParseTimes { parseMs: number; storeMs: number }

export async function parseAndStore(file: File): Promise<{ sheets: number; times: ParseTimes }> {
  const t0 = performance.now();
  const { default: readXlsxFile } = await import("read-excel-file/browser");
  const read = await readXlsxFile(file);
  const sheets: EngineSheet[] = read.map((s) => ({ name: s.sheet, rows: s.data as Cell[][] }));
  const t1 = performance.now();
  cached = sheets;
  await saveWorkbook({ name: file.name, size: file.size, sheets: sheets.map((s) => ({ name: s.name, rows: s.rows })) });
  return { sheets: sheets.length, times: { parseMs: Math.round(t1 - t0), storeMs: Math.round(performance.now() - t1) } };
}

async function sheetsOrLoad(): Promise<EngineSheet[] | null> {
  if (cached) return cached;
  const wb = await loadWorkbook();
  cached = wb ? (wb.sheets as EngineSheet[]) : null;
  return cached;
}

/** What the pages ask for. `fields` are the plan form values (date, lookahead, basis, group overrides). */
export interface JobInput {
  fields: Record<string, string>;
  register?: unknown;
  settings?: unknown;
  columnMap?: unknown;
  lang: "sv" | "en";
  sourceLabel?: string;
  query?: { from: string; to: string; line?: number };
}
export type Job = { type: "plan" | "kpi" | "pdf" | "outlook"; input: JobInput };

export async function runJob(job: Job): Promise<EngineResult<unknown>> {
  const sheets = await sheetsOrLoad();
  if (!sheets) return { ok: false, status: 400, error: "no_file" };
  const { fields: f, register, settings, columnMap, lang, sourceLabel, query } = job.input;
  if (job.type === "outlook") return attempt(() => buildOutlook({ sheets, date: f.date || factoryNow().date, register, settings, columnMap, lang }));
  if (job.type === "kpi") return tryKpiResponse({ sheets, from: query?.from ?? "", to: query?.to ?? "", line: query?.line ?? null, lang, register, settings });
  const plan = { sheets, date: f.date, lookahead: f.lookahead, basis: f.basis, groupOverride1: f.groupOverride1, groupOverride2: f.groupOverride2, register, settings, columnMap, lang, sourceLabel };
  return job.type === "plan" ? tryPlanResponse(plan) : tryPlanPdf(plan);
}

/** The first rows of one sheet, for the manual column mapping. */
export async function headRows(sheet: string, count = 12): Promise<unknown[][]> {
  const sheets = await sheetsOrLoad();
  const s = sheets?.find((x) => x.name === sheet) ?? sheets?.[0];
  return (s?.rows ?? []).slice(0, count);
}

export function forget() { cached = null; }

export interface LearnInput { register?: unknown; settings?: { learned?: LearnedStore } & Record<string, unknown>; learnSettings?: LearnSettings; userValues?: UserValues; nowIso: string }
export type LearnOutput = { ok: true; store: LearnedStore; summary: LearnSummary; warnings: unknown[] } | { ok: false; error: string };

/** Learn from the week sheets of the stored workbook and merge with what is kept (user / accepted values are never overwritten). */
export async function runLearn(input: LearnInput): Promise<LearnOutput> {
  const sheets = await sheetsOrLoad();
  if (!sheets) return { ok: false, error: "no_file" };
  const stored = input.settings?.learned ?? null;
  const learnSettings = input.learnSettings ?? stored?.settings ?? DEFAULT_LEARN_SETTINGS;
  const fresh = learnFromSheets(sheets, (input.register ?? []) as never, (input.settings ?? {}) as never, learnSettings, new Date(input.nowIso));
  const merged = mergeLearned(stored, fresh, input.userValues, { settings: learnSettings, now: new Date(input.nowIso) });
  let store = merged.store;
  // Calibration against the planner's own plan (about 3 s for 76 products): only with enough history; a failure never blocks the load.
  if (store.weeksRead >= 30) {
    try {
      const now = new Date(input.nowIso);
      store = applyCalibration(store, runBacktest(sheets as never, { register: cleanRegister(input.register), now }), now);
    } catch { /* keep the learned values without calibration */ }
  }
  return { ok: true, store, summary: merged.summary, warnings: fresh.warnings };
}
