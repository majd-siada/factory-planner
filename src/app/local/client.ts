"use client";
// Main-thread side of the local engine: one Web Worker (parse + plan + PDF off the main thread),
// with a main-thread fallback when workers are not available. The workbook never leaves the browser.
import type { EngineResult } from "@/lib/plan-engine";
import type { Job, LearnInput, LearnOutput } from "./core";
import { setProgress } from "./progress";

type Out = { id: number; kind: "progress" | "done" | "error"; phase?: "read" | "learn" | "outlook" | "plan" | "kpi" | "pdf"; result?: unknown; message?: string; ms?: number };

let worker: Worker | null = null;
let workerBroken = false;
let seq = 0;
let active = 0;
const pending = new Map<number, { resolve: (v: Out) => void; reject: (e: Error) => void }>();
export const timings: Record<string, number> = {}; // last parse/plan/kpi/pdf times in ms (also on window.__plannerTimes)

function getWorker(): Worker | null {
  if (workerBroken || typeof Worker === "undefined") return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("../workbook.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<Out>) => {
      const m = e.data;
      if (m.kind === "progress") return;
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.kind === "error") p.reject(new Error(m.message)); else p.resolve(m);
    };
    worker.onerror = () => { workerBroken = true; worker = null; for (const [, p] of pending) p.reject(new Error("worker_failed")); pending.clear(); };
    return worker;
  } catch { workerBroken = true; return null; }
}

async function track<T>(phase: "read" | "learn" | "outlook" | "plan" | "kpi" | "pdf", fileName: string | undefined, fn: () => Promise<T>): Promise<T> {
  active++;
  setProgress({ phase, fileName, startedAt: Date.now() });
  try { return await fn(); } finally { active--; if (active === 0) setProgress(null); }
}

async function send<T>(msg: { kind: "parse"; file: File } | { kind: "job"; job: Job } | { kind: "learn"; input: LearnInput } | { kind: "head"; sheet: string } | { kind: "forget" }): Promise<{ result: T; ms?: number }> {
  const w = getWorker();
  if (w) {
    try {
      const id = ++seq;
      const out = await new Promise<Out>((resolve, reject) => { pending.set(id, { resolve, reject }); w.postMessage({ id, ...msg }); });
      return { result: out.result as T, ms: out.ms };
    } catch (e) {
      if (!(e instanceof Error) || e.message !== "worker_failed") throw e; // a real error from the engine
    }
  }
  // Fallback: the same work on the main thread.
  const core = await import("./core");
  const t0 = performance.now();
  let result: unknown;
  if (msg.kind === "parse") result = await core.parseAndStore(msg.file);
  else if (msg.kind === "job") result = await core.runJob(msg.job);
  else if (msg.kind === "learn") result = await core.runLearn(msg.input);
  else if (msg.kind === "head") result = await core.headRows(msg.sheet);
  else { core.forget(); result = null; }
  return { result: result as T, ms: Math.round(performance.now() - t0) };
}

function note(key: string, ms: number | undefined) {
  if (ms === undefined) return;
  timings[key] = ms;
  (window as unknown as { __plannerTimes?: Record<string, number> }).__plannerTimes = { ...timings };
}

/** Read the xlsx in the worker and keep the parsed sheets in IndexedDB. Nothing is sent anywhere. */
export async function parseLocal(file: File): Promise<{ sheets: number; parseMs: number; storeMs: number }> {
  return track("read", file.name, async () => {
    const { result } = await send<{ sheets: number; times: { parseMs: number; storeMs: number } }>({ kind: "parse", file });
    note("parseMs", result.times.parseMs);
    note("storeMs", result.times.storeMs);
    return { sheets: result.sheets, ...result.times };
  });
}

export async function runLocal<T>(type: Job["type"], input: Job["input"]): Promise<EngineResult<T>> {
  return track(type === "plan" ? "plan" : type === "kpi" ? "kpi" : type === "outlook" ? "outlook" : "pdf", undefined, async () => {
    const { result, ms } = await send<EngineResult<T>>({ kind: "job", job: { type, input } });
    note(`${type}Ms`, ms);
    return result;
  });
}

/** Learn from the stored workbook's week sheets (in the worker, right after parsing). Pure local work; nothing is sent. */
export async function learnLocal(input: LearnInput): Promise<LearnOutput> {
  return track("learn", undefined, async () => {
    const { result, ms } = await send<LearnOutput>({ kind: "learn", input });
    note("learnMs", ms);
    return result;
  });
}

export async function headRowsLocal(sheet: string): Promise<unknown[][]> {
  return (await send<unknown[][]>({ kind: "head", sheet })).result;
}

