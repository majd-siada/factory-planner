// Trial mode: build a plan straight from an uploaded Excel file. Nothing is saved.
import { factoryNow, nextDateOnWeekday, nextWorkingDay } from "./dates";
import type { PlanRun } from "./db";
import { parseWorkbook } from "./order-source";
import { DEFAULT_LOOKAHEAD_DAYS, planForDate } from "./planning";
import { resolveInfo, sanitizeRegister } from "./products";

export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // Vercel allows 4.5 MB per request

export class UploadError extends Error {}

export async function planFromUpload(
  file: File | null,
  weekdayParam: string | null,
  lookaheadParam: string | null = null,
  now = new Date(),
  dateParam: string | null = null,
  registerJson: string | null = null,
  basisParam: string | null = null,
): Promise<PlanRun> {
  if (!file || file.size === 0) throw new UploadError("no_file");
  if (file.size > MAX_UPLOAD_BYTES) throw new UploadError("too_large");
  if (!file.name.toLowerCase().endsWith(".xlsx")) throw new UploadError("not_xlsx");

  const today = factoryNow(now).date;
  // A date (YYYY-MM-DD) wins, e.g. to test with an old file; else "0".."6" = the coming
  // weekday (0 = Sunday); else the next working day.
  const planDate = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) && !Number.isNaN(Date.parse(dateParam))
    ? dateParam
    : weekdayParam && /^[0-6]$/.test(weekdayParam)
      ? nextDateOnWeekday(today, Number(weekdayParam))
      : nextWorkingDay(today);

  let sheets;
  try {
    sheets = await parseWorkbook(Buffer.from(await file.arrayBuffer()));
  } catch {
    throw new UploadError("unreadable");
  }

  const lookahead = lookaheadParam && /^[0-3]$/.test(lookaheadParam) ? Number(lookaheadParam) : DEFAULT_LOOKAHEAD_DAYS;
  // The trial keeps the product register in the browser and sends it along.
  // Empty fields (including the line) fall back to what the product name suggests.
  let register = {};
  try {
    register = sanitizeRegister(registerJson ? JSON.parse(registerJson) : {});
  } catch {
    register = {};
  }
  const basis = basisParam === "orders" ? "orders" : "suggestion";
  const result = planForDate(sheets, planDate, (p) => resolveInfo(register, p.id, p.name), lookahead, basis);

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
