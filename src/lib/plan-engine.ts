// The shared, BROWSER-SAFE plan engine. Pure functions of already-parsed sheets plus the planner's inputs (settings, register,
// column map); no node:*, fs, database, scheduler or next/* imports anywhere on this module's import path (tests/browser-safe.test.ts
// fails if one appears). The browser parses the workbook itself (the server's request limit is smaller than the real file) and calls
// these; the stateless API routes call the very same functions, so both answer with identical JSON.
import { sanitizeColumnMap } from "./column-map";
import { defaultPlanDate, factoryNow, isValidDate } from "./dates";
import type { Lang } from "./i18n";
import { cartonCountsOf, paramsFromRegister } from "./inventory-model";
import { learnedInputs } from "./learn";
import { buildSettingsFrom } from "./stock-build";
import { computeKpis } from "./kpi";
import { parseKpiQuery } from "./kpi-request";
import { planResponseBody } from "./plan-response";
import type { PlanRun } from "./plan-run-types";
import { planWithRegister } from "./plan-extras";
import { DEFAULT_LOOKAHEAD_DAYS, type Cell, type QuantityBasis } from "./planning";
import { resolveInfo, sanitizeRegister } from "./products";
import type { GroupOverrides, RegisterError } from "./register-types";
import { validateRegisterMap } from "./register-validation";
import { sanitizeSettings } from "./settings-validation";
import type { KpiResult, SettingsError } from "./settings-types";

/** A sheet as the workbook parser delivers it (the browser's parse gives the same shape as the server's parseWorkbook). */
export interface Sheet {
  name: string;
  rows: Cell[][];
}

/** A request the engine refuses with a short code (invalid_date, invalid_range, invalid_line, no_file, too_large, not_xlsx, unreadable ...): HTTP 400. */
export class RequestError extends Error {}

/** The settings (or column map) sent with a plan request are invalid: HTTP 422 with the errors, nothing is planned. */
export class SettingsInvalidError extends Error {
  constructor(public errors: SettingsError[]) {
    super("settings_invalid");
  }
}

/** The register sent with a plan request has invalid cells: HTTP 422 with the errors, nothing is planned. */
export class RegisterInvalidError extends Error {
  constructor(public errors: RegisterError[]) {
    super("register_invalid");
  }
}

/** Everything a plan needs. `settings`, `register` and `columnMap` are the PARSED JSON values the browser holds (validated here). */
export interface PlanEngineInput {
  sheets: Sheet[];
  settings?: unknown;
  /** RegisterRow[] or the { articleNo: info } map; missing = {} (names suggest the line). */
  register?: unknown;
  /** YYYY-MM-DD; blank / missing = the next working day (tomorrow). */
  date?: string | null;
  lang?: Lang;
  /** 0..3 days; anything else = the default. */
  lookahead?: number | string | null;
  /** "orders" = PlayPlan shows the day's orders; anything else = the calculated suggestion. */
  basis?: string | null;
  groupOverride1?: string | null;
  groupOverride2?: string | null;
  columnMap?: unknown;
  /** The clock (tests); default now. */
  now?: Date;
  /** Shown as the plan's source (the file name). */
  sourceLabel?: string | null;
}

export type { PlanRun };
/** The JSON a plan request answers with (title, lines, shifts, problems ...). */
export type PlanResponse = ReturnType<typeof planResponseBody>;

const pick = (v: unknown) => (typeof v === "string" && v.trim() !== "" && v.length <= 60 ? v.trim() : undefined);

/** The register in the browser comes as RegisterRow[] or as the old { articleNo: info } map; validated, then cleaned. */
export function cleanRegister(input: unknown) {
  let value = input === undefined || input === null ? {} : input;
  if (Array.isArray(value) && value.every((r) => r && typeof r === "object" && !Array.isArray(r) && "id" in r)) {
    value = Object.fromEntries(value.map((r) => [String((r as { id: unknown }).id), r])); // anything else stays an array and is rejected below
  }
  const errors = validateRegisterMap(value);
  if (errors.length > 0) throw new RegisterInvalidError(errors);
  return sanitizeRegister(value);
}

export function cleanSettings(input: unknown) {
  const cleaned = sanitizeSettings(input ?? undefined);
  if (cleaned.errors.length > 0) throw new SettingsInvalidError(cleaned.errors);
  return cleaned.settings;
}

/** The plan as a run (the raw, English-text PlanResult the PDF is made from). Validates every input; throws RequestError / SettingsInvalidError / RegisterInvalidError. */
export function computePlanRun(input: PlanEngineInput): PlanRun {
  const now = input.now ?? new Date();
  const today = factoryNow(now).date;
  const wanted = typeof input.date === "string" ? input.date.trim() : "";
  if (wanted !== "" && !isValidDate(wanted)) throw new RequestError("invalid_date");
  const planDate = wanted !== "" ? wanted : defaultPlanDate(today);
  const lookahead = /^[0-3]$/.test(String(input.lookahead ?? "")) ? Number(input.lookahead) : DEFAULT_LOOKAHEAD_DAYS;
  const register = cleanRegister(input.register);
  const settings = cleanSettings(input.settings);
  const columns = sanitizeColumnMap(input.columnMap ?? undefined);
  if (columns.errors.length > 0) throw new SettingsInvalidError(columns.errors);
  const basis: QuantityBasis = input.basis === "orders" ? "orders" : "suggestion";
  const groupOverrides: GroupOverrides = { ...(pick(input.groupOverride1) ? { 1: pick(input.groupOverride1) } : {}), ...(pick(input.groupOverride2) ? { 2: pick(input.groupOverride2) } : {}) };
  const { learnedParams, lineOf } = learnedInputs(settings.learned, register);
  const infoFor = (p: { id: string; name: string }) => {
    const info = resolveInfo(register, p.id, p.name);
    const learnedLine = lineOf(p.id);
    return learnedLine !== undefined ? { ...info, line: learnedLine } : info;
  };
  const result = planWithRegister(input.sheets, planDate, infoFor, lookahead, basis, register, groupOverrides, { params: paramsFromRegister(register), cartonCounts: cartonCountsOf(register), learnedParams, buildSettings: buildSettingsFrom(register, settings.learned), columnMap: columns.map }, settings);
  return { id: 0, createdAt: now.toISOString(), planDate, trigger: "manual", status: "ok", error: null, sourceLabel: input.sourceLabel ?? null, sourceVersion: null, result };
}

/** The plan JSON (same as POST /api/trial/plan returns), in the UI language (default Swedish). */
export function buildPlanResponse(input: PlanEngineInput): PlanResponse {
  return planResponseBody(computePlanRun(input), input.lang ?? "sv");
}

/** The KPI request: the workbook's sheets and the period (+ optional line). */
export interface KpiEngineInput {
  sheets: Sheet[];
  settings?: unknown;
  register?: unknown;
  /** YYYY-MM-DD, inclusive. */
  from: string;
  to: string;
  /** 1..5 or blank = all lines. */
  line?: number | string | null;
  lang?: Lang;
}

/** The KPI JSON (same as POST /api/kpi returns). Throws RequestError (invalid_date / invalid_range / invalid_line), SettingsInvalidError, RegisterInvalidError. */
export function buildKpiResponse(input: KpiEngineInput): KpiResult {
  const values: Record<string, string> = { from: input.from, to: input.to, line: input.line === undefined || input.line === null ? "" : String(input.line), lang: input.lang ?? "en" };
  const q = parseKpiQuery((k) => values[k] ?? null);
  if (!q.ok) throw new RequestError(q.error);
  return computeKpis(input.sheets, cleanRegister(input.register), cleanSettings(input.settings), q.query, q.lang);
}

/** The outcome of a request without exceptions: what the routes would answer (200 body, or 400 {error} / 422 {errors}). */
export type EngineResult<T> = { ok: true; value: T } | { ok: false; status: 400 | 422; error?: string; errors?: (SettingsError | RegisterError)[] };

/** Runs an engine call and turns its refusals into the result a UI shows (same codes as the HTTP answers). */
export function attempt<T>(run: () => T): EngineResult<T> {
  try {
    return { ok: true, value: run() };
  } catch (err) {
    if (err instanceof RequestError) return { ok: false, status: 400, error: err.message };
    if (err instanceof SettingsInvalidError || err instanceof RegisterInvalidError) return { ok: false, status: 422, errors: err.errors };
    throw err;
  }
}
export const tryPlanResponse = (input: PlanEngineInput) => attempt(() => buildPlanResponse(input));
export const tryKpiResponse = (input: KpiEngineInput) => attempt(() => buildKpiResponse(input));
