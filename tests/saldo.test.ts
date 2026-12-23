// The workbook's day convention. The customers listed beside "Plan <day D>" are what the sheet's Saldo formula subtracts one column later, so
//   the sheet's Saldo cell of day D+1 = Saldo(D) + Plan(D) - orders(D)   (orders(D) = the customers listed under Plan D)
// Plan(D) and orders(D) belong together: end(D) = start(D) + Plan(D) - orders(D) is the next day's opening.
import { describe, expect, it } from "vitest";
import { computeInventory } from "@/lib/inventory-model";
import { deriveDefaults } from "@/lib/inventory";
import { computeKpis } from "@/lib/kpi";
import { buildPlanResponse } from "@/lib/plan-engine";
import { parseWeekSheet, type Cell } from "@/lib/planning";
import { saldoSeries, unmetOrders } from "@/lib/saldo";
import { DEFAULT_SETTINGS } from "@/lib/settings-types";

describe("saldoSeries", () => {
  it("Plan 500 on Monday with orders 100 listed beside it: end of Monday 700 = Tuesday's opening (the sheet's Saldo of Tuesday)", () => {
    const s = saldoSeries([{ orders: 100, plan: 500 }, { orders: 100, plan: 0 }, { orders: 100, plan: 0 }], 300);
    expect(s.map((p) => p.start)).toEqual([300, 700, 600]);
    expect(s.map((p) => p.saldo)).toEqual([200, 600, 500]); // after the day's orders, before its own production (what stock building starts from)
    expect(s.map((p) => p.end)).toEqual([700, 600, 500]);
    expect(s[1].start).toBe(s[0].start + s[0].plan - s[0].orders); // Saldo(D+1) = Saldo(D) + Plan(D) - orders(D)
  });
  it("a day's own Plan covers the orders listed beside it; a shortage is a negative END of day", () => {
    const [d] = saldoSeries([{ orders: 100, plan: 500 }], 0);
    expect(d.end).toBe(400);
    expect(unmetOrders(d)).toBe(0);
    const [short] = saldoSeries([{ orders: 100, plan: 40 }], 0);
    expect(unmetOrders(short)).toBe(60);
  });
  it("a standing backlog is counted by its growth only", () => {
    const [a, b] = saldoSeries([{ orders: 10, plan: 0 }, { orders: 10, plan: 0 }], 0);
    expect([unmetOrders(a), unmetOrders(b)]).toEqual([10, 10]);
    const [c, d] = saldoSeries([{ orders: 10, plan: 0 }, { orders: 0, plan: 0 }], 0);
    expect([unmetOrders(c), unmetOrders(d)]).toEqual([10, 0]);
  });
  it("a trusted Saldo cell of a day is the stock at the START of that day and anchors it", () => {
    const [mon, tue] = saldoSeries([{ orders: 10, plan: 5 }, { orders: 20, plan: 0, cell: 75 }], 100);
    expect([mon.start, mon.end, tue.start, tue.saldo, tue.end]).toEqual([100, 95, 75, 55, 55]);
  });
});

const H: Cell[] = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1", "Ordersum.", "Plan TIS", "K2"];
const sheets = [{ name: "652", rows: [H, [1, "Hummus A", 100, 0, 500, 100, 0, 0, 100]] as Cell[][] }]; // Mon: stock 100, orders 100, Plan 500; Tue: orders 100

describe("the workbook readers follow it", () => {
  it("KPI: Monday's Plan 500 covers the orders listed beside it: no shortage", () => {
    const k = computeKpis(sheets, { "1": { line: 1 } }, DEFAULT_SETTINGS, { fromDate: "2026-12-21", toDate: "2026-12-22" });
    expect(k.shortages.count).toBe(0);
  });
  it("KPI: with no stock and no Plan the orders are short", () => {
    const zero = [{ name: "652", rows: [H, [1, "Hummus A", 0, 0, 0, 100, 0, 0, 100]] as Cell[][] }];
    const k = computeKpis(zero, { "1": { line: 1 } }, DEFAULT_SETTINGS, { fromDate: "2026-12-21", toDate: "2026-12-22" });
    expect(k.shortages.rows).toEqual([{ date: "2026-12-21", productId: "1", line: 1, unmet: 100 }, { date: "2026-12-22", productId: "1", line: 1, unmet: 100 }]);
  });
  it("inventory: Tuesday starts with Monday's end: 100 + 500 - 100 = 500", () => {
    const inv = computeInventory({ sheets, date: "2026-12-22", movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 1 }).items[0];
    expect(inv.onHand).toBe(500);
  });
  it("history for the safety / max-level rules: the day's end stock is after its own production", () => {
    const weeks = [{ id: "1", name: "A", startStock: 100, startStockCounted: true, days: { 1: { orders: 100, plan: 500 }, 2: { orders: 100, plan: 0 } } }];
    expect(deriveDefaults(weeks, 1).maxLevel).toBe(950); // end stocks [500, 400]: P75 = 475, x 2
  });
});

describe("opening stock: carried from the previous week", () => {
  const W: Cell[] = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1", "Ordersum.", "Plan TIS", "K2", "Ordersum.", "Plan ONS", "K3"];
  const week = (name: string, inv: Cell, mon: [number, number], tue: [number, number] = [0, 0], wed: [number, number] = [0, 0]) => ({
    name,
    rows: [W, [1, "Hummus A", inv, 0, mon[0], mon[1], 0, tue[0], tue[1], 0, wed[0], wed[1]]] as Cell[][],
  });
  const onHand = (sheets2: { name: string; rows: Cell[][] }[], date: string) => computeInventory({ sheets: sheets2, date, movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 1 }).items[0];
  it("a 0 in Inv. Jeeves is a filler: week 651 ends with 90, week 652 starts with 90 (no false shortage)", () => {
    const sheets2 = [week("651", 100, [0, 10]), week("652", 0, [0, 50])];
    expect(computeKpis(sheets2, { "1": { line: 1 } }, DEFAULT_SETTINGS, { fromDate: "2026-12-21", toDate: "2026-12-21" }).shortages.count).toBe(0);
    expect(onHand(sheets2, "2026-12-21").onHand).toBe(90);
  });
  it("a count that differs from the carried stock never overrides it: the carry is used and a count_differs warning is made", () => {
    const sheets2 = [week("651", 100, [0, 10]), week("652", 25, [0, 50])];
    const inv = onHand(sheets2, "2026-12-21");
    expect(inv.onHand).toBe(90);
    expect(inv.countCheck).toEqual({ count: 25, carried: 90, row: 2 });
    const plan = buildPlanResponse({ sheets: sheets2, date: "2026-12-21", lang: "sv" });
    expect(plan.problemsDetail).toContainEqual({ kind: "count_differs", sheet: "652", row: 2, product: "Hummus A", count: 25, carried: 90 });
    expect(plan.problems.join(" ")).toContain("har inventering 25 men lager från förra veckan är 90");
    expect(buildPlanResponse({ sheets: sheets2, date: "2026-12-21", lang: "en" }).problems.join(" ")).toContain("a count of 25 but the stock carried from last week is 90");
  });
  it("the first sheet in the file uses the count; a 0 filler is silent; a product missing in the previous week starts from its count", () => {
    expect(onHand([week("652", 40, [0, 10])], "2026-12-21").onHand).toBe(40);
    const filler = buildPlanResponse({ sheets: [week("651", 100, [0, 10]), week("652", 0, [0, 50])], date: "2026-12-21", lang: "en" });
    expect(filler.problemsDetail.filter((p) => p.kind === "count_differs")).toEqual([]);
    const other: { name: string; rows: Cell[][] } = { name: "651", rows: [W, [9, "Other", 100, 0, 0, 10, 0, 0, 0, 0, 0, 0]] };
    expect(onHand([other, week("652", 30, [0, 5])], "2026-12-21").onHand).toBe(30);
  });
  it("the carry crosses week 53 and 653 -> 701", () => {
    const wk = (name: string, inv: Cell, orders: number) => week(name, inv, [0, orders]);
    expect(onHand([wk("652", 100, 10), wk("653", 7, 20), wk("701", 0, 5)], "2027-01-04").onHand).toBe(100 - 10 - 20);
  });
  it("the projection is the end of day: Monday's Plan 500 with orders 100 listed beside it ends at 400, a Tuesday Plan reaches Tuesday's end", () => {
    const one = onHand([week("652", 0, [500, 100])], "2026-12-21");
    const three = computeInventory({ sheets: [week("652", 0, [500, 100])], date: "2026-12-21", movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 3 }).items[0];
    expect(one.onHand).toBe(0);
    expect(three.series.withPlan).toEqual([400, 400, 400]);
    expect(three.series.stock).toEqual([-100, -100, -100]); // if nothing is made
    const tue = computeInventory({ sheets: [week("652", 0, [0, 100], [500, 0], [0, 0])], date: "2026-12-21", movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 3 }).items[0];
    expect(tue.series.withPlan).toEqual([-100, 400, 400]);
  });
});

describe("the sheet's own Saldo cells", () => {
  const HS: Cell[] = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Saldo", "Plan MÅN", "K1", "Ordersum.", "Saldo", "Plan TIS", "K2"];
  // 25 products: Monday orders 10, Plan 5; Tuesday's Saldo cell = the stock at the start of Tuesday = Monday's cell + 5 - 10
  const rows = (tuesdayCell: number, mondayCell = 100, inv: Cell = 0): Cell[][] => [HS, ...Array.from({ length: 25 }, (_, i) => [100 + i, `Hummus ${i}`, inv, 0, mondayCell, 5, 10, 0, tuesdayCell, 0, 20] as Cell[])];
  it("a sheet whose Saldo cells follow the sheet's own formula is trusted: Tuesday's cell is the stock at the start of Tuesday and anchors it", () => {
    const p = parseWeekSheet("652", rows(95)).products[0];
    expect(p.days[2]).toMatchObject({ saldoCell: 95, orders: 20 });
    expect(p.days[1]!.saldoCell).toBeUndefined(); // Monday opens from the carry, not from its (Saldo Fredag) cell
  });
  it("a Saldo column that does not follow the formula (or is a zero filler) is ignored", () => {
    expect(parseWeekSheet("652", rows(1234)).products[0].days[2]!.saldoCell).toBeUndefined();
    expect(parseWeekSheet("652", rows(0, 0)).products[0].days[2]!.saldoCell).toBeUndefined();
  });
});
