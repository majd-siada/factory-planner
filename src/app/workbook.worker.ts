// Web Worker: parses the workbook and runs the plan / key figures / PDF off the main thread.
import { forget, headRows, parseAndStore, runJob, runLearn, type Job, type LearnInput } from "./local/core";

type In =
  | { id: number; kind: "parse"; file: File }
  | { id: number; kind: "job"; job: Job }
  | { id: number; kind: "learn"; input: LearnInput }
  | { id: number; kind: "head"; sheet: string }
  | { id: number; kind: "forget" };

self.onmessage = async (e: MessageEvent<In>) => {
  const m = e.data;
  try {
    if (m.kind === "parse") {
      (self as unknown as Worker).postMessage({ id: m.id, kind: "progress", phase: "read" });
      (self as unknown as Worker).postMessage({ id: m.id, kind: "done", result: await parseAndStore(m.file) });
    } else if (m.kind === "job") {
      (self as unknown as Worker).postMessage({ id: m.id, kind: "progress", phase: m.job.type });
      const t0 = performance.now();
      const result = await runJob(m.job);
      (self as unknown as Worker).postMessage({ id: m.id, kind: "done", result, ms: Math.round(performance.now() - t0) });
    } else if (m.kind === "learn") {
      (self as unknown as Worker).postMessage({ id: m.id, kind: "progress", phase: "learn" });
      const t0 = performance.now();
      const result = await runLearn(m.input);
      (self as unknown as Worker).postMessage({ id: m.id, kind: "done", result, ms: Math.round(performance.now() - t0) });
    } else if (m.kind === "head") {
      (self as unknown as Worker).postMessage({ id: m.id, kind: "done", result: await headRows(m.sheet) });
    } else {
      forget();
      (self as unknown as Worker).postMessage({ id: m.id, kind: "done", result: null });
    }
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: m.id, kind: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
