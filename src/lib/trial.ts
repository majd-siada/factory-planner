// Trial mode: build a plan straight from an uploaded Excel file. Nothing is saved.
import { factoryNow, nextDateOnWeekday, nextWorkingDay, weekdayOf } from "./dates";
import type { PlanRun } from "./db";
import { parseWorkbook } from "./order-source";
import { findDaySheet, parseDaySheet, planForWeekday, suggestLine, type Line } from "./planning";

export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // Vercel allows 4.5 MB per request

export class UploadError extends Error {}

/**
 * Lines come from the product name (hummus -> 1, falafel -> 2, sås/sauce -> 3,
 * ompack/repack -> 4), because the trial keeps no saved settings.
 * Products that match nothing are reported as "no line chosen".
 */
function linesFromNames(products: string[]): Record<string, Line> {
  const out: Record<string, Line> = {};
  for (const p of products) {
    const l = suggestLine(p);
    if (l) out[p] = l;
  }
  return out;
}

export async function planFromUpload(file: File | null, weekdayParam: string | null, now = new Date()): Promise<PlanRun> {
  if (!file || file.size === 0) throw new UploadError("no_file");
  if (file.size > MAX_UPLOAD_BYTES) throw new UploadError("too_large");
  if (!file.name.toLowerCase().endsWith(".xlsx")) throw new UploadError("not_xlsx");

  const today = factoryNow(now).date;
  // "0".."6" = a chosen weekday (0 = Sunday); empty = next working day.
  const planDate = weekdayParam && /^[0-6]$/.test(weekdayParam)
    ? nextDateOnWeekday(today, Number(weekdayParam))
    : nextWorkingDay(today);

  let sheets;
  try {
    sheets = await parseWorkbook(Buffer.from(await file.arrayBuffer()));
  } catch {
    throw new UploadError("unreadable");
  }

  const wd = weekdayOf(planDate);
  const sheet = findDaySheet(sheets, wd);
  const products = sheet ? parseDaySheet(sheet.name, sheet.rows).totals.map((t) => t.product) : [];
  const result = planForWeekday(sheets, wd, linesFromNames(products));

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
