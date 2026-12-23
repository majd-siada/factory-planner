// Real-workbook shape (made-up data): ISO week 53 and the year boundary, helper/template sheets, header on row 3, duplicate "Artikelnr".
import { describe, expect, it } from "vitest";
import { computeInventory } from "@/lib/inventory-model";
import { buildKpiResponse, buildPlanResponse } from "@/lib/plan-engine";
import { findWeekSheet, isWeekSheet, planForDateDetailed, weekSheetNames, type Cell } from "@/lib/planning";

// Row 1: day name + note, row 2: customer codes, row 3: the header (two "Artikelnr" columns, "Saldo Fredag", "Inv. Jeeves").
const HEADER = ["Artikelnr", "Artikelnr", "Artikel", "Ordersum.", "Saldo Fredag", "Inv. Jeeves", "Plan MÅN", "K1", "Ordersum.", "Plan TIS", "K2"];
const week = (rows: Cell[][]): Cell[][] => [["", "", "", "", "", "", "Måndag (anm.)", "", "", "Tisdag"], ["", "", "", "", "", "", "", "C1", "", "", "C2"], HEADER, ...rows];
// id, id2, name, ordersum, saldo, inv, planMon, ordersMon, ordersumTue, planTue, ordersTue
const P = (inv: Cell, planMon: number, ordMon: number, planTue: number, ordTue: number): Cell[] => [1, "A-1", "Hummus A 150gx6", 0, 0, inv, planMon, ordMon, 0, planTue, ordTue];
const helper = (name: string): { name: string; rows: Cell[][] } => ({ name, rows: [["Kampanj", "Pris"], ["Hummus", 12]] });
const sheets = [
  { name: "Mall", rows: week([P(null, 0, 0, 0, 0)]) }, // the template: has the header but is not a week sheet by name
  ...["Kampanj 275g", "Plan långtid", "Söndags lista", "bemanning", "Blad1", "Blad2", "Truck kort."].map(helper),
  { name: "652", rows: week([P(5, 0, 0, 0, 80)]) }, // 2026-12-21 week
  { name: "653", rows: week([P(100, 0, 40, 0, 30)]) }, // 2026-12-28 week (ISO week 53): Mon end 60, Tue end 30
  { name: "701", rows: week([P(null, 0, 20, 0, 0)]) }, // 2027-01-04 week: no count, carried from 653
];

describe("ISO week 53 and the year boundary", () => {
  it("sheet names: 2026-12-28..2027-01-03 is week 53 (653), 2027-01-04 is week 1 of 2027 (701)", () => {
    for (const d of ["2026-12-28", "2026-12-31", "2027-01-01", "2027-01-03"]) expect(weekSheetNames(d)).toEqual(["653", "2653"]);
    expect(weekSheetNames("2027-01-04")).toEqual(["701", "2701"]);
    expect(weekSheetNames("2025-12-29")).toEqual(["601", "2601"]); // 2026 week 1 starts in December 2025
    expect(findWeekSheet(sheets, "2027-01-03")?.name).toBe("653");
    expect(findWeekSheet(sheets, "2027-01-04")?.name).toBe("701");
  });
  it("stock carries from 653 into 701 and the look-ahead of Sunday 2027-01-03 reads 701's Monday", () => {
    // the stock is CARRIED whenever there is a previous week (the counts of 653 / 701 never override it):
    // 652: 5 - 80 (Tue) = -75; 653: -75 - 40 (Mon) - 30 (Tue) = -145; 701 starts there
    const inv = computeInventory({ sheets, date: "2027-01-04", movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 1 });
    expect(inv.items[0].onHand).toBe(-145);
    const { result, candidates } = planForDateDetailed(sheets, "2027-01-03", () => ({ line: 1 }), 1, "suggestion", {});
    // Sunday has no day block; the look-ahead is Monday 2027-01-04 (701): orders 20, against the carried stock -145
    const item = [...result.lines.flatMap((l) => l.items), ...candidates][0];
    expect(item).toMatchObject({ stock: -145, ordersAhead: 20 });
  });
  it("KPIs across 2026-W53 -> 2027-W01: both weeks appear, stock is carried, same-weekday history crosses the boundary", () => {
    const k = buildKpiResponse({ sheets, from: "2026-12-28", to: "2027-01-10", lang: "en" });
    expect(Object.keys(k.plannedVsRequired.byWeek).sort()).toEqual(["2026-W53", "2027-W01"]);
    expect(k.plannedVsRequired.byWeek["2027-W01"].required).toBe(20);
    expect(k.plannedVsRequired.byWeek["2026-W53"].required).toBe(70);
    // Monday 2027-01-04 (orders 20) has Monday history 2026-12-28 (orders 40) in the 4 weeks before: a forecast exists to judge
    expect(k.forecastAccuracy.accuracyPct).not.toBeNull();
  });
});

describe("helper and template sheets", () => {
  it("are ignored silently: no problems, no sheet_missing, for a date whose week sheet exists", () => {
    const out = buildPlanResponse({ sheets, date: "2026-12-29", lang: "en", register: { "1": { name: "A", line: 1, cartonCount: 10 } } });
    expect(out.problemsDetail.filter((p) => p.kind !== "count_differs")).toEqual([]);
    expect(out.sheet).toMatchObject({ name: "653", found: true });
  });
  it("isWeekSheet: the name must be a week code (digit + week 01-53, or 2-digit year + week) AND the sheet needs the header row", () => {
    const by = (name: string) => isWeekSheet(sheets.find((s) => s.name === name) ?? { name, rows: week([]) });
    for (const ok of ["517", "552", "601", "653", "701", "2653"]) expect(isWeekSheet({ name: ok, rows: week([]) }), ok).toBe(true);
    for (const bad of ["Mall", "Blad1", "Kampanj 275g", "000", "654", "560", "6", "bemanning", "Plan långtid"]) expect(isWeekSheet({ name: bad, rows: week([]) }), bad).toBe(false);
    expect(by("Mall")).toBe(false); // the template has the header but a non-week name
    expect(isWeekSheet({ name: "653", rows: [["Kampanj"], [1]] })).toBe(false); // week name, no header row
  });
  it("a week-named sheet WITHOUT the header does not hide the real one, and a missing week reports sheet_missing once", () => {
    const withBroken = [{ name: "653", rows: [["x"]] as Cell[][] }, ...sheets.filter((s) => s.name !== "653")];
    expect(findWeekSheet(withBroken, "2026-12-29")?.name).toBe("653"); // still found (header_missing is then reported for it)
    const out = buildPlanResponse({ sheets, date: "2026-06-02", lang: "en" });
    expect(out.problemsDetail).toEqual([{ kind: "sheet_missing", sheet: "623" }]);
  });
});

describe("header on row 3 with two 'Artikelnr' columns", () => {
  it("the first Artikelnr is the article number; the duplicate header raises no problem", () => {
    const out = buildPlanResponse({ sheets, date: "2026-12-22", lang: "en", register: { "1": { name: "A", line: 1, cartonCount: 10 } } });
    expect(out.problemsDetail.filter((p) => ["header_missing", "duplicate_product", "columns_dropped"].includes(p.kind))).toEqual([]);
    expect(out.products.map((p) => p.id)).toEqual(["1"]); // not "A-1"
    expect(out.lines.flatMap((l) => l.items)[0]).toMatchObject({ id: "1", product: "Hummus A 150gx6" });
  });
});
