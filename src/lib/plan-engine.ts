// TEMPORARY STUB (Front end): the real browser-safe engine comes from Back end (take theirs when merging).
import type { Cell } from "./planning";
import type { PlanFailureBody } from "./plan-engine-types";

export interface EngineSheet { name: string; rows: Cell[][] }
export interface PlanInput { sheets: EngineSheet[]; fields: Record<string, string>; register: unknown; settings: unknown; columnMap?: unknown; lang: "sv" | "en" }
export type EngineResult<T> = { ok: true; value: T } | ({ ok: false } & PlanFailureBody);
export function buildPlanResponse(_i: PlanInput): EngineResult<unknown> { return { ok: false, status: 500, error: "not_implemented" }; }
export function buildKpiResponse(_i: PlanInput & { query: { from: string; to: string; line?: number } }): EngineResult<unknown> { return { ok: false, status: 500, error: "not_implemented" }; }
export async function buildPlanPdf(_i: PlanInput): Promise<EngineResult<Uint8Array>> { return { ok: false, status: 500, error: "not_implemented" }; }
