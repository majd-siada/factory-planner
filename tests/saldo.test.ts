// The workbook's day convention: Saldo(D) = Saldo(D-1) + Plan(D-1) - Orders(D). A day's own production reaches the NEXT day.
import { describe, expect, it } from "vitest";
import { computeInventory } from "@/lib/inventory-model";
import { deriveDefaults } from "@/lib/inventory";
import { computeKpis } from "@/lib/kpi";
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
  it("a value above 0 is still a count (it restarts the stock)", () => {
    const sheets2 = [week("651", 100, [0, 10]), week("652", 25, [0, 50])];
    const inv = computeInventory({ sheets: sheets2, date: "2026-12-21", movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 1 }).items[0];
    expect(inv.onHand).toBe(25);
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
