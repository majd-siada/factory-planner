// The local engine's work, shared by the Web Worker and the main-thread fallback:
// parse the xlsx, keep the sheets in IndexedDB, and run the plan / key figures / PDF from them.
import type { Cell } from "@/lib/planning";
import { buildKpiResponse, buildPlanPdf, buildPlanResponse, type EngineResult, type EngineSheet, type PlanInput } from "@/lib/plan-engine";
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

export type Job = { type: "plan" | "kpi" | "pdf"; input: Omit<PlanInput, "sheets"> & { query?: { from: string; to: string; line?: number } } };

export async function runJob(job: Job): Promise<EngineResult<unknown>> {
  const sheets = await sheetsOrLoad();
  if (!sheets) return { ok: false, status: 400, error: "no_file" };
  const input = { ...job.input, sheets } as PlanInput & { query: { from: string; to: string; line?: number } };
  if (job.type === "plan") return buildPlanResponse(input);
  if (job.type === "kpi") return buildKpiResponse(input);
  return buildPlanPdf(input);
}

/** The first rows of one sheet, for the manual column mapping. */
export async function headRows(sheet: string, count = 12): Promise<unknown[][]> {
  const sheets = await sheetsOrLoad();
  const s = sheets?.find((x) => x.name === sheet) ?? sheets?.[0];
  return (s?.rows ?? []).slice(0, count);
}

export function forget() { cached = null; }
