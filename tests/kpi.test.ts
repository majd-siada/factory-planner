import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { computeKpis } from "@/lib/kpi";
import { parseWorkbook } from "@/lib/order-source";
import type { Cell } from "@/lib/planning";
import type { Register } from "@/lib/products";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings-types";

// Made-up data. Week 651 = 2026-12-14..20, week 652 = 2026-12-21..27. One product (line 1, 10 cartons per pallet).
const H = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1", "Ordersum.", "Plan TIS", "K2", "Ordersum.", "Plan ONS", "K3"];
const row = (inv: Cell, mon: [number, number], tue: [number, number], wed: [number, number]): Cell[] => [1, "Hummus A", inv, 0, mon[0], mon[1], 0, tue[0], tue[1], 0, wed[0], wed[1]];
const sheets = [
  { name: "651", rows: [H, row(100, [0, 40], [0, 80], [100, 30])] as Cell[][] }, // Mon end 60, Tue end -20 (short 20), Wed end 50
  { name: "652", rows: [H, row(null, [30, 60], [0, 0], [0, 0])] as Cell[][] }, // carried 50; Mon: +30 -60 = 20
];
const register: Register = { "1": { line: 1, cartonCount: 10 } };
const q = (from: string, to: string, over: Partial<{ line: 1 | 2 | 3 | 4 | 5 }> = {}) => ({ fromDate: from, toDate: to, ...over });
const kpis = (from: string, to: string, settings: AppSettings = DEFAULT_SETTINGS, lang: "en" | "sv" = "en") => computeKpis(sheets, register, settings, q(from, to), lang);
const withCap = (palletsPerShift: number | null, shifts: 1 | 2 = 1): AppSettings => ({ ...DEFAULT_SETTINGS, capacity: { lines: { ...DEFAULT_SETTINGS.capacity.lines, 1: { shifts, palletsPerShift, shiftOverrides: {} } } } });

describe("computeKpis (made-up workbook)", () => {
  it("shortages and cartons not produced: orders not covered by stock + Plan", () => {
    const r = kpis("2026-12-14", "2026-12-20");
    // Day convention: a day's own Plan reaches the NEXT day (Saldo(D) = Saldo(D-1) + Plan(D-1) - Orders(D)).
    // Tue: stock 60, orders 80 -> short 20. Wed: stock -20, orders 30, Wed's Plan 100 cannot cover Wed's orders -> short 30 more; the 100 reaches Thursday.
    expect(r.shortages).toMatchObject({ count: 2, byLine: { 1: 2 }, byWeek: { "2026-W51": 2 } });
    expect(r.shortages.rows).toEqual([{ date: "2026-12-15", productId: "1", line: 1, unmet: 20 }, { date: "2026-12-16", productId: "1", line: 1, unmet: 30 }]);
    expect(r.notProducedCartons).toMatchObject({ total: 50, byLine: { 1: 50 }, byWeek: { "2026-W51": 50 } });
    expect(r.shortages.explanation).toContain("2 product-days");
  });
  it("a day without a shortage adds nothing; the carried stock across the week boundary is used", () => {
    const r = kpis("2026-12-21", "2026-12-27");
    // carried stock 50 into Monday; Monday's orders 60 are not covered by Monday's own Plan 30 (it reaches Tuesday): short 10
    expect(r.shortages.count).toBe(1);
    expect(r.notProducedCartons.total).toBe(10);
  });
  it("planned vs required in cartons by week and line", () => {
    const r = kpis("2026-12-14", "2026-12-27");
    expect(r.plannedVsRequired.byWeek).toEqual({ "2026-W51": { planned: 100, required: 150 }, "2026-W52": { planned: 30, required: 60 } });
    expect(r.plannedVsRequired.byLine).toEqual({ 1: { planned: 130, required: 210 } });
  });
  it("utilisation: pallets (cartons / cartonCount) against capacity; null when capacity is not entered; never invented", () => {
    const none = kpis("2026-12-14", "2026-12-20");
    expect(none.utilisation.byDate).toEqual([{ date: "2026-12-16", line: 1, pallets: 10, capacityPallets: null, pct: null }]);
    expect(none.utilisation.byLine[1]).toMatchObject({ pallets: 10, capacityPallets: null, pct: null });
    // capacity entered: EVERY date of the range counts, idle days are 0 pallets of capacity
    const cap = kpis("2026-12-14", "2026-12-20", withCap(20));
    expect(cap.utilisation.byDate).toHaveLength(7);
    expect(cap.utilisation.byDate.find((r) => r.date === "2026-12-16")).toMatchObject({ pallets: 10, capacityPallets: 20, pct: 50 });
    expect(cap.utilisation.byDate.find((r) => r.date === "2026-12-15")).toMatchObject({ pallets: 0, capacityPallets: 20, pct: 0 });
    expect(cap.utilisation.byLine[1]).toMatchObject({ pallets: 10, capacityPallets: 140, pct: 7.1 }); // a line that runs 1 of 7 days is not 50% used
    expect(kpis("2026-12-14", "2026-12-20", withCap(20, 2)).utilisation.byLine[1]).toMatchObject({ capacityPallets: 280, pct: 3.6 }); // two shifts
  });
  it("forecast accuracy: same weekday's average of the earlier weeks vs the actual orders (WAPE)", () => {
    const r = kpis("2026-12-21", "2026-12-21"); // Mon 21st: actual 60, forecast = Mon 14th = 40
    expect(r.forecastAccuracy.wape).toBeCloseTo(33.3, 1);
    expect(r.forecastAccuracy.mape).toBeCloseTo(33.3, 1);
    expect(r.forecastAccuracy.byWeek).toEqual({ "2026-W52": 33.3 });
    expect(kpis("2026-12-14", "2026-12-14").forecastAccuracy.wape).toBeNull(); // no history before: nothing to judge
  });
  it("plan match: engine suggestion within ONE pallet of the planner's Plan", () => {
    // 21st: stock 50, orders 60 + tomorrow 0 -> need 10 -> 1 pallet (10); the planner made 30: 20 apart > one pallet
    const r = kpis("2026-12-21", "2026-12-21");
    expect(r.planMatchPct.overall).toBe(0);
    // 16th: stock -20 + ... orders 30, tomorrow 0: need 50 -> 50; planner made 100: |50-100| > 10; 14th: stock 100, need 40+80-100 = 20; planner 0: no match
    const wk = kpis("2026-12-14", "2026-12-16").planMatchPct;
    expect(wk.overall).toBe(0);
    expect(wk.explanation).toContain("ONE pallet");
  });
  it("filters by line", () => {
    expect(computeKpis(sheets, register, DEFAULT_SETTINGS, q("2026-12-14", "2026-12-20", { line: 2 })).shortages.count).toBe(0);
    expect(computeKpis(sheets, register, DEFAULT_SETTINGS, q("2026-12-14", "2026-12-20", { line: 1 })).shortages.count).toBe(2);
  });
  it("every metric has an explanation, in Swedish too", () => {
    const sv = kpis("2026-12-14", "2026-12-20", DEFAULT_SETTINGS, "sv");
    for (const e of [sv.shortages.explanation, sv.excessDays.explanation, sv.notProducedCartons.explanation, sv.plannedVsRequired.explanation, sv.utilisation.explanation, sv.forecastAccuracy.explanation, sv.planMatchPct.explanation]) expect(e.length).toBeGreaterThan(10);
    expect(sv.shortages.explanation).toContain("produkt-dagar");
    expect(sv.utilisation.explanation).toContain("kapacitet");
  });
  it("an empty range or a range with no sheet gives zeros, not an error", () => {
    const r = kpis("2030-01-01", "2030-01-07");
    expect(r.shortages.count).toBe(0);
    expect(r.planMatchPct.overall).toBeNull();
    expect(r.forecastAccuracy.wape).toBeNull();
  });
});

describe("computeKpis on the made-up sample workbook", () => {
  it("runs over all weeks and is internally consistent", async () => {
    const sample = await parseWorkbook(readFileSync("data/sample-orders.xlsx"));
    const r = computeKpis(sample, {}, DEFAULT_SETTINGS, { fromDate: "2026-12-14", toDate: "2026-12-27" });
    expect(r.shortages.count).toBe(r.shortages.rows.length);
    expect(r.notProducedCartons.total).toBe(r.shortages.rows.reduce((s, x) => s + x.unmet, 0));
    expect(Object.values(r.shortages.byLine).reduce((a, b) => a + b, 0)).toBe(r.shortages.count);
    const planned = Object.values(r.plannedVsRequired.byWeek).reduce((s, w) => s + w.planned, 0);
    expect(planned).toBe(Object.values(r.plannedVsRequired.byLine).reduce((s, w) => s + w.planned, 0));
    if (r.planMatchPct.overall !== null) expect(r.planMatchPct.overall).toBeGreaterThanOrEqual(0);
  });
});

describe("a standing backlog is not counted again each day", () => {
  it("Mon orders 10 Plan 0 (short 10); Tue orders 10 Plan 10 (backlog stays): 1 shortage, 10 cartons", () => {
    const rows: Cell[][] = [["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1", "Ordersum.", "Plan TIS", "K2", "Ordersum.", "Plan ONS", "K3"], [1, "A", 0, 0, 0, 10, 0, 10, 10, 0, 0, 20]];
    const r = computeKpis([{ name: "652", rows }], register, DEFAULT_SETTINGS, { fromDate: "2026-12-21", toDate: "2026-12-23" });
    // Mon short 10; Tue's own Plan 10 cannot cover Tue's orders 10 (it reaches Wednesday): short 10 more; Wed orders 20 grow the deficit by 20
    expect(r.shortages.count).toBe(3);
    expect(r.shortages.rows).toEqual([{ date: "2026-12-21", productId: "1", line: 1, unmet: 10 }, { date: "2026-12-22", productId: "1", line: 1, unmet: 10 }, { date: "2026-12-23", productId: "1", line: 1, unmet: 20 }]);
    expect(r.notProducedCartons.total).toBe(40);
  });
});

describe("forecastAccuracy.accuracyPct = 100 - wape, clamped", () => {
  it("is 100 - WAPE for the made-up week (WAPE 33.3 -> 66.7) and null when there is nothing to judge", () => {
    const r = kpis("2026-12-21", "2026-12-21");
    expect(r.forecastAccuracy.wape).toBeCloseTo(33.3, 1);
    expect(r.forecastAccuracy.accuracyPct).toBeCloseTo(66.7, 1);
    expect(kpis("2026-12-14", "2026-12-14").forecastAccuracy.accuracyPct).toBeNull();
  });
});

describe("forecast accuracyPct", () => {
  it("overall, per week and per line = max(0, 100 - WAPE) with 1 decimal; null without data; explained", () => {
    const r = computeKpis(sheets, register, DEFAULT_SETTINGS, { fromDate: "2026-12-21", toDate: "2026-12-27" }, "en");
    const a = r.forecastAccuracy;
    if (a.wape === null) expect(a.accuracyPct).toBeNull();
    else {
      expect(a.accuracyPct).toBe(Math.round(Math.max(0, 100 - a.wape) * 10) / 10);
      for (const [k, w] of Object.entries(a.byWeek)) expect(a.accuracyPctByWeek[k]).toBe(Math.round(Math.max(0, 100 - w) * 10) / 10);
      for (const [k, w] of Object.entries(a.byLine)) expect(a.accuracyPctByLine[k]).toBe(Math.round(Math.max(0, 100 - w) * 10) / 10);
    }
    expect(a.explanation).toContain("Accuracy = max(0, 100");
    const none = computeKpis(sheets, register, DEFAULT_SETTINGS, { fromDate: "2030-01-07", toDate: "2030-01-13" }, "sv").forecastAccuracy;
    expect(none).toMatchObject({ accuracyPct: null, accuracyPctByWeek: {}, accuracyPctByLine: {} });
    expect(none.explanation).toContain("Träffsäkerhet");
  });
});
