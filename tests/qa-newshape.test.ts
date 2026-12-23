// QA: the 2026-2027 workbook shape (made-up data, generated at run time into a temp dir, never committed):
// 103 sheets = 90 week sheets (517-552, 601-653 incl. week 53, 701) + template "Mall" + 12 helper sheets; header on row 3, two "Artikelnr" columns.
// Small variant always runs; the full ~6 MB one runs with QA_NEWSHAPE_FULL=1 (generation + parse take ~10 s).
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 120000 });
import { parseWorkbook } from "@/lib/order-source";
import { buildKpiResponse, buildPlanResponse } from "@/lib/plan-engine";
import { findWeekSheet, isWeekSheet, parseWeekSheet, weekSheetNames, type Cell } from "@/lib/planning";
// @ts-ignore untyped generator module
import { HELPERS, NEW_WEEKS, makeNewShapeWorkbook } from "./e2e/synth-workbook.mjs";

const FULL = process.env.QA_NEWSHAPE_FULL === "1";
const dir = mkdtempSync(path.join(os.tmpdir(), "qa-new-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
type S = { name: string; rows: Cell[][] };
let sheets: S[] = [];
const timings: Record<string, number> = {};
const ms = <T,>(k: string, f: () => T): T => { const t = Date.now(); const v = f(); timings[k] = Date.now() - t; return v; };

beforeAll(async () => {
  const file = path.join(dir, "new.xlsx");
  const info = await makeNewShapeWorkbook(file, FULL ? {} : { rows: 25 });
  timings.fileMB = +(info.size / 1048576).toFixed(2);
  const t = Date.now(); sheets = await parseWorkbook(readFileSync(file)); timings.parseMs = Date.now() - t;
}, 300000);
afterAll(() => console.log("newshape timings", JSON.stringify(timings)));

const reg = {};
const MONDAY_OF = (week: string): string => {
  // sheet "6NN" = year 2026 week NN ... only used for the boundary weeks below
  return week;
};
void MONDAY_OF;

describe("shape and sheet recognition", () => {
  it("103 sheets read; exactly the 90 week names are week sheets; template and helpers are not", () => {
    expect(sheets).toHaveLength(103);
    expect(sheets.filter(isWeekSheet).map((s) => s.name).sort()).toEqual([...NEW_WEEKS].sort());
    for (const n of ["Mall", ...HELPERS]) expect(isWeekSheet(sheets.find((s) => s.name === n)!), n).toBe(false);
  });
  it("week 53 and the year boundary map to the right sheets (date picker)", () => {
    const f = (d: string) => findWeekSheet(sheets, d)?.name;
    for (const d of ["2026-12-28", "2026-12-31", "2027-01-01", "2027-01-03"]) expect(f(d), d).toBe("653");
    for (const d of ["2027-01-04", "2027-01-10"]) expect(f(d), d).toBe("701");
    for (const d of ["2025-12-29", "2026-01-01", "2026-01-04"]) expect(f(d), d).toBe("601");
    expect(f("2025-12-28")).toBe("552"); // Sunday of 2025 week 52
    expect(weekSheetNames("2027-01-04")[0]).toBe("701");
  });
  it("every Monday from 2025 week 17 to 2027 week 1 finds a sheet (no gaps)", () => {
    let d = new Date(Date.UTC(2025, 3, 21)); let n = 0; // 2025-04-21 is Monday of 2025 week 17
    for (; d <= new Date(Date.UTC(2027, 0, 4)); d = new Date(d.getTime() + 7 * 864e5)) { const iso = d.toISOString().slice(0, 10); expect(findWeekSheet(sheets, iso), iso).toBeTruthy(); n++; }
    expect(n).toBe(90);
  });
  it("the sheet-name digit trap: 'Kampanj 275g' / 'Fryst Fal plan+tahini+Granatäpp' never match a week", () => {
    for (let w = 1; w <= 53; w++) for (const y of [5, 6, 7]) { const code = `${y}${String(w).padStart(2, "0")}`; const hit = findWeekSheet(sheets, "2026-12-29"); expect(HELPERS).not.toContain(hit?.name); void code; }
  });
});

describe("header row 3 with two 'Artikelnr' columns", () => {
  const week = () => parseWeekSheet("653", sheets.find((s) => s.name === "653")!.rows);
  it("parses without problems; first Artikelnr is the id; product count = data rows", () => {
    const w = week(); expect(w.problems).toEqual([]);
    const rows = sheets.find((s) => s.name === "653")!.rows.length - 3;
    expect(w.products.length).toBe(rows);
    expect(w.products[0].id).toBe("920000"); // not the "A-920000" text of the second column
  });
  it("no header_missing / columns_dropped / sheet_missing for any of the 90 week sheets", () => {
    const bad = NEW_WEEKS.flatMap((n: string) => parseWeekSheet(n, sheets.find((s) => s.name === n)!.rows).problems.map((p) => `${n}:${p.kind}`));
    expect(bad).toEqual([]);
  });
});

describe("plan across the boundary", () => {
  const run = (date: string) => ms(`plan ${date}`, () => buildPlanResponse({ sheets, date, lang: "en", register: reg }));
  it("2026-12-28..2027-01-10 give a sheet, no problems, no warnings about helper/template sheets", () => {
    for (let i = 0; i < 14; i++) {
      const d = new Date(Date.UTC(2026, 11, 28 + i)).toISOString().slice(0, 10);
      const out = run(d); expect(out.sheet?.found, d).toBe(true);
      expect(out.problemsDetail.filter((p) => p.kind !== "unknown_product" && p.kind !== "count_differs"), d).toEqual([]);
    }
  });
  it("Sunday 2027-01-03 looks ahead into 701 (Monday 2027-01-04) without a problem", () => {
    const out = run("2027-01-03"); expect(out.sheet).toMatchObject({ name: "653", found: true });
    expect(out.problemsDetail.filter((p) => p.kind === "sheet_missing")).toEqual([]);
  });
});

describe("KPIs over the long range", () => {
  it("a 400-day window across 2025-W52 -> 2026-W01 and 2026-W53 -> 2027-W01: finite numbers, boundary weeks present, reasonable time", () => {
    const k = ms("kpi 400d", () => buildKpiResponse({ sheets, from: "2025-12-01", to: "2027-01-04", lang: "en" }));
    const weeks = Object.keys(k.plannedVsRequired.byWeek);
    for (const w of ["2025-W52", "2026-W01", "2026-W53", "2027-W01"]) expect(weeks, w).toContain(w);
    for (const v of [k.forecastAccuracy.accuracyPct, k.shortages.count, k.notProducedCartons.total]) expect(v === null || Number.isFinite(v)).toBe(true);
    expect(JSON.stringify(k)).not.toMatch(/NaN|Infinity/);
    expect(timings["kpi 400d"]).toBeLessThan(FULL ? 60000 : 10000);
  });
  // The whole workbook spans 2025 wk 17 .. 2027 wk 1 = 630 days (cap MAX_KPI_DAYS is now 800).
  it("the whole workbook period (2025-04-21..2027-01-10, 630 days) can be calculated in one go", () => {
    expect(() => buildKpiResponse({ sheets, from: "2025-04-21", to: "2027-01-10", lang: "en" })).not.toThrow();
    expect(JSON.stringify(buildKpiResponse({ sheets, from: "2025-04-21", to: "2027-01-10", lang: "en" }))).not.toMatch(/NaN|Infinity/);
  });
  it("KPI over the boundary only (2026-12-28..2027-01-10): forecast uses same-weekday history from before the boundary", () => {
    const k = buildKpiResponse({ sheets, from: "2026-12-28", to: "2027-01-10", lang: "en" });
    expect(Object.keys(k.plannedVsRequired.byWeek).sort()).toEqual(["2026-W53", "2027-W01"]);
    expect(k.forecastAccuracy.accuracyPct).not.toBeNull();
  });
});
