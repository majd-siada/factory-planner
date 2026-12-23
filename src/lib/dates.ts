// Calendar helpers. Dates are plain "YYYY-MM-DD" strings so that time zones
// never shift a day by accident. The factory's clock is Europe/Stockholm.

export const FACTORY_TIME_ZONE = "Europe/Stockholm";

/** Current date and time on the factory clock. */
export function factoryNow(now: Date = new Date()): { date: string; time: string; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: FACTORY_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  return { date, time: `${get("hour")}:${get("minute")}`, weekday: weekdayOf(date) };
}

function toUtc(date: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Invalid date: ${date}`);
  return new Date(`${date}T00:00:00Z`);
}

/** True for a real calendar date written YYYY-MM-DD (2026-02-30 is not) in a sane range (years 2000-2100). */
export function isValidDate(date: unknown): date is string {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  if (date < "2000-01-01" || date > "2100-12-31") return false;
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

/** 0 = Sunday, 1 = Monday ... 6 = Saturday */
export function weekdayOf(date: string): number {
  const hit = weekdayCache.get(date);
  if (hit !== undefined) return hit;
  const wd = toUtc(date).getUTCDay();
  if (weekdayCache.size > 50_000) weekdayCache.clear();
  weekdayCache.set(date, wd);
  return wd;
}

export function addDays(date: string, days: number): string {
  const key = `${date}|${days}`;
  const hit = addCache.get(key);
  if (hit !== undefined) return hit;
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + days);
  const out = d.toISOString().slice(0, 10);
  if (addCache.size > 200_000) addCache.clear();
  addCache.set(key, out);
  return out;
}

// The backtest and the learning ask for the same few thousand dates millions of times: small bounded caches.
const weekdayCache = new Map<string, number>();
const addCache = new Map<string, string>();

/**
 * The factory's working days (0 = Sunday ... 6 = Saturday).
 * Majd, 2026-12-20: all 7 days. Change this list if the week gets shorter again.
 */
export const WORKING_DAYS: readonly number[] = [0, 1, 2, 3, 4, 5, 6];

export function isWorkingDay(date: string, workingDays: readonly number[] = WORKING_DAYS): boolean {
  return workingDays.includes(weekdayOf(date));
}

/** The first working day strictly after `date` (with all 7 days: tomorrow). */
export function nextWorkingDay(date: string, workingDays: readonly number[] = WORKING_DAYS): string {
  if (workingDays.length === 0) throw new Error("No working days configured");
  let d = addDays(date, 1);
  while (!isWorkingDay(d, workingDays)) d = addDays(d, 1);
  return d;
}

/** The year an ISO week belongs to (the year of that week's Thursday). 2027-01-01 -> 2026. */
export function isoWeekYear(date: string): number {
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  return d.getUTCFullYear();
}

/** ISO 8601 week number (weeks start on Monday, week 1 holds the first Thursday). */
export function isoWeek(date: string): number {
  const d = toUtc(date);
  const wd = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - wd); // Thursday of this week
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.ceil(((d.getTime() - yearStart) / 86400000 + 1) / 7);
}

/** The first date after `today` that falls on `weekday` (0 = Sunday, 1 = Monday ... 6 = Saturday). */
export function nextDateOnWeekday(today: string, weekday: number): string {
  if (weekday < 0 || weekday > 6) throw new Error(`Invalid weekday: ${weekday}`);
  let d = addDays(today, 1);
  while (weekdayOf(d) !== weekday) d = addDays(d, 1);
  return d;
}

/**
 * Day picker (date first): the date the picker starts on = tomorrow on the factory clock.
 * `today` is a YYYY-MM-DD string, e.g. defaultPlanDate(todayStockholm()). The planner then picks any date.
 */
export function defaultPlanDate(today: string): string {
  return addDays(today, 1);
}

/** Today's date on the factory clock (Europe/Stockholm), YYYY-MM-DD. Safe to import in the browser. */
export function todayStockholm(now: Date = new Date()): string {
  return factoryNow(now).date;
}

/** The Monday of ISO week `week` of ISO year `year` ("2026", 53 -> "2026-12-28"); null when that year has no such week (52-week years have no week 53). */
export function mondayOfIsoWeek(year: number, week: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(week) || week < 1 || week > 53) return null;
  const jan4 = `${String(year).padStart(4, "0")}-01-04`; // always in ISO week 1
  const monday = addDays(jan4, -((weekdayOf(jan4) + 6) % 7) + 7 * (week - 1));
  return isoWeekYear(monday) === year && isoWeek(monday) === week ? monday : null;
}
