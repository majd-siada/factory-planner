// The workbook's day convention: Saldo(D) = Saldo(D-1) + Plan(D-1) - Orders(D). A day's own production reaches the NEXT day.
import { describe, expect, it } from "vitest";
import { computeInventory } from "@/lib/inventory-model";
import { deriveDefaults } from "@/lib/inventory";
import { computeKpis } from "@/lib/kpi";
import { buildPlanResponse } from "@/lib/plan-engine";
import type { Cell } from "@/lib/planning";
import { saldoSeries, unmetOrders } from "@/lib/saldo";
import { DEFAULT_SETTINGS } from "@/lib/settings-types";

describe("saldoSeries", () => {
  it("Plan 500 on Monday reaches Tuesday's saldo, not Monday's", () => {
    const s = saldoSeries([{ orders: 100, plan: 500 }, { orders: 100, plan: 0 }, { orders: 100, plan: 0 }], 300);
    expect(s.map((p) => p.start)).toEqual([300, 700, 600]);
    expect(s.map((p) => p.saldo)).toEqual([200, 600, 500]); // Monday 200 (its Plan 500 is NOT in it), Tuesday 600 = 200 + 500 - 100
    expect(s.map((p) => p.end)).toEqual([700, 600, 500]); // end of day = after its own production
    expect(s[1].saldo).toBe(s[0].saldo + s[0].plan - s[1].orders); // Saldo(D) = Saldo(D-1) + Plan(D-1) - Orders(D)
  });
  it("a day's own production cannot cover that day's orders", () => {
    const [d] = saldoSeries([{ orders: 100, plan: 500 }], 0);
    expect(d.saldo).toBe(-100);
    expect(unmetOrders(d)).toBe(100);
  });
  it("a standing backlog is counted by its growth only", () => {
    const [a, b] = saldoSeries([{ orders: 10, plan: 0 }, { orders: 10, plan: 0 }], 0);
    expect([unmetOrders(a), unmetOrders(b)]).toEqual([10, 10]);
    const [c, d] = saldoSeries([{ orders: 10, plan: 0 }, { orders: 0, plan: 0 }], 0);
    expect([unmetOrders(c), unmetOrders(d)]).toEqual([10, 0]);
  });
});

const H: Cell[] = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1", "Ordersum.", "Plan TIS", "K2"];
const sheets = [{ name: "652", rows: [H, [1, "Hummus A", 100, 0, 500, 100, 0, 0, 100]] as Cell[][] }]; // Mon: stock 100, orders 100, Plan 500; Tue: orders 100

describe("the workbook readers follow the convention", () => {
  it("KPI: Monday's Plan 500 does not cover Monday's orders but reaches Tuesday", () => {
    const k = computeKpis(sheets, { "1": { line: 1 } }, DEFAULT_SETTINGS, { fromDate: "2026-12-21", toDate: "2026-12-22" });
    expect(k.shortages.count).toBe(0); // Mon start 100 covers orders 100; Tue start 500
  });
  it("KPI: with no stock, Monday's own Plan does not help Monday (short 100) and Tuesday is covered", () => {
    const zero = [{ name: "652", rows: [H, [1, "Hummus A", 0, 0, 500, 100, 0, 0, 100]] as Cell[][] }];
    const k = computeKpis(zero, { "1": { line: 1 } }, DEFAULT_SETTINGS, { fromDate: "2026-12-21", toDate: "2026-12-22" });
    expect(k.shortages.rows).toEqual([{ date: "2026-12-21", productId: "1", line: 1, unmet: 100 }]);
  });
  it("inventory: Tuesday starts with Monday's stock after its own production: 100 + 500 - 100 = 500", () => {
    const inv = computeInventory({ sheets, date: "2026-12-22", movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 1 }).items[0];
    expect(inv.onHand).toBe(500);
  });
  it("history for the safety / max-level rules: the day's end stock is after its own production", () => {
    const weeks = [{ id: "1", name: "A", startStock: 100, startStockCounted: true, days: { 1: { orders: 100, plan: 500 }, 2: { orders: 100, plan: 0 } } }];
    expect(deriveDefaults(weeks, 1).maxLevel).toBe(950); // end stocks after production [500, 400]: P75 = 475, x 2
  });
});

describe("opening stock and projection follow the planner's own Saldo", () => {
  const W: Cell[] = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1", "Ordersum.", "Plan TIS", "K2", "Ordersum.", "Plan ONS", "K3"];
  const week = (name: string, inv: Cell, mon: [number, number], tue: [number, number] = [0, 0], wed: [number, number] = [0, 0]) => ({
    name,
    rows: [W, [1, "Hummus A", inv, 0, mon[0], mon[1], 0, tue[0], tue[1], 0, wed[0], wed[1]]] as Cell[][],
  });
  it("a 0 in Inv. Jeeves is a filler, not a count: week 651 ends with 90, week 652 starts with 90 (no false shortage)", () => {
    const sheets2 = [week("651", 100, [0, 10]), week("652", 0, [0, 50])]; // 651: 100 - 10 = 90 on Monday; 652 Monday orders 50
    const k = computeKpis(sheets2, { "1": { line: 1 } }, DEFAULT_SETTINGS, { fromDate: "2026-12-21", toDate: "2026-12-21" });
    expect(k.shortages.count).toBe(0);
    const inv = computeInventory({ sheets: sheets2, date: "2026-12-21", movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 1 }).items[0];
    expect(inv.onHand).toBe(90);
  });
  it("a count that differs from the carried stock never overrides it: the carry is used and a count_differs warning is made", () => {
    const sheets2 = [week("651", 100, [0, 10]), week("652", 25, [0, 50])];
    const inv = computeInventory({ sheets: sheets2, date: "2026-12-21", movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 1 }).items[0];
    expect(inv.onHand).toBe(90);
    expect(inv.countCheck).toEqual({ count: 25, carried: 90, row: 2 });
    const plan = buildPlanResponse({ sheets: sheets2, date: "2026-12-21", lang: "sv" });
    expect(plan.problemsDetail).toContainEqual({ kind: "count_differs", sheet: "652", row: 2, product: "Hummus A", count: 25, carried: 90 });
    expect(plan.problems.join(" ")).toContain("har inventering 25 men lager från förra veckan är 90");
    expect(buildPlanResponse({ sheets: sheets2, date: "2026-12-21", lang: "en" }).problems.join(" ")).toContain("a count of 25 but the stock carried from last week is 90");
  });
  it("the first sheet in the file uses the count; a 0 filler is ignored silently; a product missing in the previous week starts from its count", () => {
    const first = [week("652", 40, [0, 10])];
    expect(computeInventory({ sheets: first, date: "2026-12-21", movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 1 }).items[0].onHand).toBe(40);
    const filler = buildPlanResponse({ sheets: [week("651", 100, [0, 10]), week("652", 0, [0, 50])], date: "2026-12-21", lang: "en" });
    expect(filler.problemsDetail.filter((p) => p.kind === "count_differs")).toEqual([]);
    const other: { name: string; rows: Cell[][] } = { name: "651", rows: [W, [9, "Other", 100, 0, 0, 10, 0, 0, 0, 0, 0, 0]] };
    expect(computeInventory({ sheets: [other, week("652", 30, [0, 5])], date: "2026-12-21", movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 1 }).items[0].onHand).toBe(30);
  });
  it("the carry crosses week 53 and 653 -> 701", () => {
    const wk = (name: string, inv: Cell, orders: number) => week(name, inv, [0, orders]);
    const items = computeInventory({ sheets: [wk("652", 100, 10), wk("653", 7, 20), wk("701", 0, 5)], date: "2027-01-04", movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 1 }).items[0];
    expect(items.onHand).toBe(100 - 10 - 20); // 701 starts from 653's end, not from the count 7 of 653
  });
  it("the projection is the saldo: Monday's Plan 500 does not cover Monday's own orders (-100), it reaches Tuesday", () => {
    const sheets3 = [week("652", 0, [500, 100], [0, 0], [0, 0])];
    const item = computeInventory({ sheets: sheets3, date: "2026-12-21", movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 3 }).items[0];
    expect(item.series.withPlan).toEqual([-100, 400, 400]);
    expect(item.series.stock).toEqual([-100, -100, -100]); // if nothing is made
  });
  it("a Tuesday Plan reaches Wednesday", () => {
    const sheets3 = [week("652", 0, [0, 100], [500, 0], [0, 0])];
    const item = computeInventory({ sheets: sheets3, date: "2026-12-21", movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 3 }).items[0];
    expect(item.series.withPlan).toEqual([-100, -100, 400]);
  });
});

describe("the sheet's own Saldo cells", () => {
  const HS: Cell[] = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Saldo", "Plan MÅN", "K1", "Ordersum.", "Saldo", "Plan TIS", "K2"];
  // 25 products: Monday orders 10, Plan 5 (Saldo cell 90 = the stock 100 minus the orders), Tuesday orders 20 (Saldo cell = 90 + 5 - 20 = 75)
  const rows = (tuesdaySaldo: number, inv: Cell = 0): Cell[][] => [HS, ...Array.from({ length: 25 }, (_, i) => [100 + i, `Hummus ${i}`, inv, 0, 90, 5, 10, 0, tuesdaySaldo, 0, 20] as Cell[])];
  it("a sheet whose Saldo column follows the day convention is trusted: the Monday cell is the opening stock (Inv. Jeeves 0 is a filler), and the cells are the actual trajectory", async () => {
    const { parseWeekSheet } = await import("@/lib/planning");
    const p = parseWeekSheet("652", rows(75)).products[0];
    expect(p).toMatchObject({ startStock: 100, startStockCounted: true });
    expect(p.days[1]).toMatchObject({ saldo: 90, orders: 10, plan: 5 });
    expect(p.days[2]).toMatchObject({ saldo: 75 });
    const [mon, tue] = saldoSeries([{ orders: 10, plan: 5, saldo: 90 }, { orders: 20, plan: 0, saldo: 75 }], 999);
    expect([mon.start, mon.saldo, mon.end, tue.start, tue.saldo]).toEqual([100, 90, 95, 95, 75]);
  });
  it("a Saldo column that does not follow the convention (or is a zero filler) is ignored: the stock is carried / counted as before", async () => {
    const { parseWeekSheet } = await import("@/lib/planning");
    const wrong = parseWeekSheet("652", rows(1234, 40)).products[0];
    expect(wrong.days[1]!.saldo).toBeUndefined();
    expect(wrong).toMatchObject({ startStock: 40, startStockCounted: true });
    const filler = parseWeekSheet("652", rows(0, 0).map((r, i) => (i === 0 ? r : r.map((c, k) => (k === 4 ? 0 : c))))).products[0];
    expect(filler.days[1]!.saldo).toBeUndefined();
  });
});
