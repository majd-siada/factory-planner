// Trial mode: build a plan straight from an uploaded Excel file. Nothing is saved.
import { defaultPlanDate, factoryNow, isValidDate } from "./dates";
import type { PlanRun } from "./db";
import { parseWorkbook } from "./order-source";
import { DEFAULT_LOOKAHEAD_DAYS } from "./planning";
import { cartonCountsOf, paramsFromRegister } from "./inventory-model";
import { planWithRegister } from "./plan-extras";
import type { GroupOverrides, RegisterError } from "./register-types";
import { validateRegisterMap } from "./register-validation";
import type { SettingsError } from "./settings-types";
import { sanitizeColumnMap } from "./column-map";
import { sanitizeSettings } from "./settings-validation";
import { resolveInfo, sanitizeRegister } from "./products";

import { MAX_UPLOAD_BYTES } from "./limits";

export { MAX_UPLOAD_BYTES };

export class UploadError extends Error {}

/** The settings sent with a plan request are invalid: answer 422 with the errors and plan nothing. */
export class SettingsInvalidError extends Error {
  constructor(public errors: SettingsError[]) {
    super("settings_invalid");
  }
}

/** The register sent with a plan request has invalid cells: answer 422 with the errors and plan nothing. */
export class RegisterInvalidError extends Error {
  constructor(public errors: RegisterError[]) {
    super("register_invalid");
  }
}

export async function planFromUpload(
  file: File | null,
  dateParam: string | null,
  lookaheadParam: string | null = null,
  now = new Date(),
  registerJson: string | null = null,
  basisParam: string | null = null,
  groupOverrides: GroupOverrides = {},
  settingsJson: string | null = null,
  columnMapJson: string | null = null,
): Promise<PlanRun> {
  if (!file || file.size === 0) throw new UploadError("no_file");
  if (file.size > MAX_UPLOAD_BYTES) throw new UploadError("too_large");
  if (!file.name.toLowerCase().endsWith(".xlsx")) throw new UploadError("not_xlsx");

  const today = factoryNow(now).date;
  // Date first: the planner picks the day. Blank = tomorrow. A date that is not a real calendar date is an error.
  const wanted = dateParam?.trim() ?? "";
  if (wanted !== "" && !isValidDate(wanted)) throw new UploadError("invalid_date");
  const planDate = wanted !== "" ? wanted : defaultPlanDate(today);

  let sheets;
  try {
    sheets = await parseWorkbook(Buffer.from(await file.arrayBuffer()));
  } catch {
    throw new UploadError("unreadable");
  }

  const lookahead = lookaheadParam && /^[0-3]$/.test(lookaheadParam) ? Number(lookaheadParam) : DEFAULT_LOOKAHEAD_DAYS;
  // The trial keeps the product register in the browser and sends it along.
  // Empty fields (including the line) fall back to what the product name suggests.
  let registerInput: unknown = {};
  try {
    registerInput = registerJson ? JSON.parse(registerJson) : {};
  } catch {
    registerInput = {};
  }
  // The register may come as the new RegisterRow[] or as the old { articleNo: info } map.
  if (Array.isArray(registerInput) && registerInput.every((r) => r && typeof r === "object" && !Array.isArray(r) && "id" in r)) {
    registerInput = Object.fromEntries(registerInput.map((r) => [String(r.id), r])); // anything else stays an array and is rejected below
  }
  const registerErrors = validateRegisterMap(registerInput); // the server re-validates what the browser sends
  if (registerErrors.length > 0) throw new RegisterInvalidError(registerErrors);
  const register = sanitizeRegister(registerInput);
  // Settings (capacity, shifts, adjustments ...) live in the browser and are sent along; the server validates and never stores them.
  let settingsInput: unknown;
  try {
    settingsInput = settingsJson ? JSON.parse(settingsJson) : undefined;
  } catch {
    throw new SettingsInvalidError([{ path: "", code: "invalid" }]);
  }
  const cleaned = sanitizeSettings(settingsInput);
  if (cleaned.errors.length > 0) throw new SettingsInvalidError(cleaned.errors);
  // Manual column mapping (only where automatic header detection fails): validated and bounded.
  let columnMapInput: unknown;
  try {
    columnMapInput = columnMapJson ? JSON.parse(columnMapJson) : undefined;
  } catch {
    throw new SettingsInvalidError([{ path: "columnMap", code: "invalid" }]);
  }
  const columns = sanitizeColumnMap(columnMapInput);
  if (columns.errors.length > 0) throw new SettingsInvalidError(columns.errors);
  const basis = basisParam === "orders" ? "orders" : "suggestion";
  const result = planWithRegister(sheets, planDate, (p) => resolveInfo(register, p.id, p.name), lookahead, basis, register, groupOverrides, { params: paramsFromRegister(register), cartonCounts: cartonCountsOf(register), columnMap: columns.map }, cleaned.settings);

  return {
    id: 0,
    createdAt: now.toISOString(),
    planDate,
    trigger: "manual",
    status: "ok",
    error: null,
    sourceLabel: file.name,
    sourceVersion: null,
    result,
  };
}
