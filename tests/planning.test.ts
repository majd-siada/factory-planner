import { describe, expect, it } from "vitest";
import { addDays, factoryNow, isoWeek, isoWeekYear, nextWorkingDay } from "@/lib/dates";
import { explainPlanItem, explainSuggestion, parseCartons, parseWeekSheet, planForDate, planHeaderDay, startStockOf, suggestLine, weekEndStock, weekSheetNames, type Cell, type ProductWeek } from "@/lib/planning";

describe("nextWorkingDay", () => {
  it("is always tomorrow with the default 7-day week", () => {
    expect(nextWorkingDay("2026-12-24")).toBe("2026-12-25"); // Thu -> Fri
    expect(nextWorkingDay("2026-12-26")).toBe("2026-12-27"); // Sat -> Sun
    expect(nextWorkingDay("2026-12-31")).toBe("2027-01-01"); // year boundary
  });

  // A shorter week still works if WORKING_DAYS is changed (e.g. back to Mon-Thu).
  const monThu = [1, 2, 3, 4];
  it.each([
    ["2026-12-21", "2026-12-22"], // Mon -> Tue
    ["2026-12-23", "2026-12-24"], // Wed -> Thu
    ["2026-12-24", "2026-12-28"], // Thu -> next Mon
    ["2026-12-27", "2026-12-28"], // Sun -> Mon
    ["2026-12-31", "2027-01-04"], // Thu -> Mon across the year
  ])("Mon-Thu week: %s -> %s", (from, to) => {
    expect(nextWorkingDay(from, monThu)).toBe(to);
  });

  it("rejects an empty week", () => {
    expect(() => nextWorkingDay("2026-12-21", [])).toThrow();
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("factoryNow uses Stockholm time", () => {
  it("is already the next day in Stockholm at 23:30 UTC", () => {
    expect(factoryNow(new Date("2026-12-20T23:30:00Z"))).toEqual({ date: "2026-12-21", time: "00:30", weekday: 1 });
  });
  it("handles summer time (UTC+2)", () => {
    expect(factoryNow(new Date("2026-06-15T13:00:00Z")).time).toBe("15:00");
  });
});

describe("isoWeek", () => {
  it.each([
    ["2026-12-21", 52],
    ["2027-01-04", 1],
    ["2026-01-01", 1],
    ["2027-01-01", 53], // 2026 has 53 ISO weeks
  ])("%s is week %i", (d, w) => expect(isoWeek(d)).toBe(w));

  it("knows which year a week belongs to", () => {
    expect(isoWeekYear("2027-01-01")).toBe(2026);
    expect(isoWeekYear("2024-12-30")).toBe(2025);
  });
});

describe("weekSheetNames (last digit of year + week, like the real file)", () => {
  it.each([
    ["2022-12-12", ["250", "2250"]],
    ["2023-01-02", ["301", "2301"]],
    ["2026-12-21", ["652", "2652"]],
    ["2027-01-01", ["653", "2653"]], // still ISO week 53 of 2026
    ["2027-01-04", ["701", "2701"]],
  ])("%s -> %j", (d, names) => expect(weekSheetNames(d)).toEqual(names));
});

describe("parseCartons", () => {
  it.each([
    [null, 0],
    ["", 0],
    [" ", 0],
    [0, 0],
    [12, 12],
    [" 40 ", 40],
    ["1 200", 1200],
    [2.5, 2.5],
    ["2,5", 2.5],
    [-3, null],
    ["abc", null],
    [true, null],
  ])("%j -> %j", (input, out) => expect(parseCartons(input as never)).toBe(out));
});

describe("planHeaderDay", () => {
  it.each([
    ["Plan MÅN", 1], ["Plan Tis", 2], ["Plan Ons", 3], ["Plan TOR", 4], ["Plan FRE", 5], ["Plan Lör", 6], ["plan sön", 0],
    ["Planering", null], ["Ordersum.", null], [null, null],
  ])("%j -> %j", (h, day) => expect(planHeaderDay(h)).toBe(day));
});

// A small week in the real layout. Columns move around on purpose (an extra
// customer on Tuesday) to prove that reading goes by header text.
const H = ["Artikelnr", "Artikel", null, "Ordersum.", "Saldo Fredag", "Inv. Jeeves", "Plan MÅN", "ICA", "ASKO",
  "Ordersum.", "Saldo", "Inv.", "Plan Tis", "SOK", "LTP", "Havi",
  "Ordersum.", "Saldo", "Inv.", "Plan Ons", "ICA",
  "Ordersum.", "Saldo", "Inv. FRE", "Plan Lör", "Order"];
const week: Cell[][] = [
  [null, null, null, null, null, null, "Måndag"],
  [],
  [null, null, null, null, null, null, null, 506209, 506216],
  H,
  //       id      name                     -    sum  saldoF inv  planM ICA ASKO | sum saldo inv planT SOK LTP Havi | sum saldo inv planO ICA | sum saldo inv planL order
  [194101, "Hummus Original 275gx6",       null, 0,   2781, 2781, 720, 500, 114,   614, 0, null, 432, 576, null, null, 576, 0, null, null, 591, 0, 0, null, null, 0],
  [194091, "Hummus Rödbeta 150gx6",        null, 0,   0,    0,    null, 36, 22,    58, 0, null, null, 126, null, null, 126, 0, null, null, null, 0, 0, null, null, 0],
  [194087, "Falafel 2kgx2",                null, 0,   0,    0,    null, null, null, 0, 0, null, null, null, null, "tio", 0, 0, null, null, null, 0, 0, null, null, 0],
  [null, "EspressoS", 40000], // note rows without an article number are ignored
];

describe("parseWeekSheet", () => {
  const { products, problems } = parseWeekSheet("250", week);

  it("reads every product with its start stock and each day's plan and orders", () => {
    expect(products.map((p) => p.id)).toEqual(["194101", "194091", "194087"]);
    expect(products[0]).toMatchObject({
      id: "194101",
      name: "Hummus Original 275gx6",
      startStock: 2781,
      startStockCounted: true,
      days: { 1: { plan: 720, orders: 614 }, 2: { plan: 432, orders: 576 }, 3: { plan: 0, orders: 591 }, 6: { plan: 0, orders: 0 } },
    });
  });

  it("reports invalid numbers with the Excel row and counts them as 0", () => {
    expect(problems).toEqual([{ kind: "invalid_number", row: 7, product: "Falafel 2kgx2", column: "Havi", value: "tio" }]);
    expect(products[2].days[2]).toEqual({ plan: 0, orders: 0 });
  });

  it("reports missing columns", () => {
    expect(parseWeekSheet("x", [["foo"]]).problems).toEqual([{ kind: "header_missing", sheet: "x", column: "Artikelnr" }]);
    expect(parseWeekSheet("x", [["Artikelnr", "Artikel"], [1, "A"]]).problems).toEqual([{ kind: "header_missing", sheet: "x", column: "Inv. Jeeves" }]);
  });
});

describe("planForDate", () => {
  const sheets = [{ name: "652", rows: week }];
  const lines: Record<string, 1 | 2 | 3 | 4> = { "194101": 1, "194091": 1 };

  it("picks the week sheet by date, groups by line, and leaves out products with nothing to produce", () => {
    const plan = planForDate(sheets, "2026-12-22", (p) => ({ line: lines[p.id], brand: "Sevan" }), 0); // Tuesday
    expect(plan.lines[0].items).toHaveLength(1);
    expect(plan.lines[0].items[0]).toMatchObject({
      id: "194091", product: "Hummus Rödbeta 150gx6", cartons: 184, stock: -58, orders: 126, ordersAhead: 0, plannerPlan: 0, quantity: 184, info: { line: 1, brand: "Sevan" },
      // the shared calculation: no reserve, no pallet size (data-derived default, assumed)
      reserve: 0, available: -58, position: -58, netRequirement: 184, rounded: 184, palletSize: 1, batchSource: "default", assumed: true,
      explanation: "Stock -58; orders next 1 day 126; safety 0; target 126; required 184.",
    });
    expect(plan.totalCartons).toBe(184);
    expect(plan.lookaheadDays).toBe(0);
    expect(plan.quantityBasis).toBe("suggestion");
  });

  it("can put the day's orders on the PlayPlan instead of the suggestion", () => {
    const plan = planForDate(sheets, "2026-12-22", (p) => ({ line: lines[p.id] }), 0, "orders");
    expect(plan.lines[0].items.map((i) => [i.id, i.quantity])).toEqual([["194101", 576], ["194091", 126]]);
    expect(plan.totalCartons).toBe(702);
  });

  it("leaves out products with nothing to do and flags products without a line", () => {
    const plan = planForDate(sheets, "2026-12-21", () => ({}), 1);
    // Only products to produce need a line: one hummus; the other is covered by stock, falafel has no orders.
    expect(plan.problems.filter((p) => p.kind === "unknown_product")).toHaveLength(1);
  });

  it("reports a missing week sheet", () => {
    expect(planForDate(sheets, "2027-01-04", () => ({ line: 1 }), 1).problems).toEqual([{ kind: "sheet_missing", sheet: "701" }]);
    expect(planForDate([{ name: "2652", rows: week }], "2026-12-22", () => ({ line: 1 }), 1).problems.map((p) => p.kind)).not.toContain("sheet_missing"); // 2-digit year also works
  });

  it("reports a weekday column the sheet does not have", () => {
    const plan = planForDate(sheets, "2026-12-24", () => ({ line: 1 }), 1); // Thursday: no "Plan TOR" in this sheet
    expect(plan.problems).toContainEqual({ kind: "day_missing", sheet: "652", day: 4 });
  });
});

describe("explainPlanItem", () => {
  const old = { id: "1", product: "A", cartons: 184, stock: -58, orders: 126, ordersAhead: 20, plannerPlan: 0, quantity: 184, info: {} };
  it("old stored runs (without the shared-calculation fields) keep the old text", () => {
    expect(explainPlanItem(old, 1)).toBe("Expected stock -58; orders today 126 + next 1 day 20; need 146 - -58 = 204.".replace("204", "184"));
    expect(explainPlanItem(old, 1, "sv")).toContain("Förväntat lager -58");
  });
  it("new items get the reserve and pallet text in the UI language", () => {
    const item = { ...old, stock: 700, quantity: 4320, netRequirement: 4300, rounded: 4320, reserve: 1000, available: -300, position: -300, incoming: 0, palletSize: 144, target: 4000, safety: 0, forecast: 4000, forecastEstimated: 0, coverageDays: 1, capped: false };
    expect(explainPlanItem(item, 0)).toBe("Stock -300 (on hand 700, reserve 1000, reserved 0, incoming 0); orders next 1 day 4000; safety 0; target 4000; required 4300 -> rounded to 4320 = 30 pallets x 144.");
    expect(explainPlanItem(item, 0, "sv")).toContain("avrundat till 4320 = 30 pallar x 144");
  });
});

describe("suggestLine (follows the file's groups)", () => {
  it.each([
    ["Sevan Hummus Original 275gx6", 1],
    ["Toum vitlökssås 200gx6", 1],
    ["Sevan Aubergineröra 150gx6", 1],
    ["Sevan Hummus Vitlök 150gx6", 1],
    ["Gucamole  150 gX6", 1],
    ["Sevan Falafel Fryst Gråärta 2kgx2", 2],
    ["Sevan Burgare Vego Fryst 18x90g", 2],
    ["Arket Ärtröra Fryst EKO 1kgx6", 2],
    ["Sevan Vitlök Pressad Färsk 1kgx2", 2],
    ["Fafas Ambasås 1kgX6", 3],
    ["Ompackning Oliver 1kg", 4],
    ["Something else", undefined],
  ])("%s -> %j", (name, line) => expect(suggestLine(name)).toBe(line));
});


// ---------- week-boundary and last-block fixes ----------

// Saturday is the LAST block: no closing "Ordersum.", followed by a weekly total and price/kg columns.
const HW = ["Artikelnr", "Artikel", "Ordersum.", "Saldo Fredag", "Inv. Jeeves", "Plan MÅN", "ICA",
  "Ordersum.", "Saldo", "Inv.", "Plan Lör", "Kund Norge", "Kund Finland", null, "Order", "Utpris", "Kg/kartong", "CD"];
//   id    name    sum saldo inv   planM ICA | sum saldo inv planL Norge Finland - Order Utpris Kg CD
const weekW = (inv: Cell, mon: Cell, sat1: Cell, sat2: Cell): Cell[][] => [
  HW,
  [1, "Hummus A", 0, 0, inv, 0, mon, 0, 0, null, 0, sat1, sat2, null, 999, 45.5, 1.65, 1.65],
];

describe("parseWeekSheet: last block (Saturday / Sunday)", () => {
  it("reads customers of the last block and leaves out the total, price and kg columns", () => {
    const { products } = parseWeekSheet("652", weekW(50, 10, 30, 12));
    expect(products[0].days[6]).toEqual({ plan: 0, orders: 42 });
    expect(products[0].days[1]).toEqual({ plan: 0, orders: 10 });
  });

  it("reads a Sunday block that follows Saturday", () => {
    const header = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan Lör", "K1", "Ordersum.", "Plan Sön", "K2", "K3", "Utpris"];
    const { products } = parseWeekSheet("652", [header, [1, "A", 0, 0, 0, 5, 0, 0, 7, 8, 99]]);
    expect(products[0].days).toEqual({ 6: { plan: 0, orders: 5 }, 0: { plan: 0, orders: 15 } });
  });

  it("a blank AND a 0 in Inv. Jeeves are 'not counted' (0 is a filler in the real file: the stock carries over); a value above 0 is a count", () => {
    expect(parseWeekSheet("x", weekW(null, 1, 0, 0)).products[0]).toMatchObject({ startStock: 0, startStockCounted: false });
    expect(parseWeekSheet("x", weekW(0, 1, 0, 0)).products[0]).toMatchObject({ startStock: 0, startStockCounted: false });
    expect(parseWeekSheet("x", weekW(40, 1, 0, 0)).products[0]).toMatchObject({ startStock: 40, startStockCounted: true });
  });
});

describe("week boundary", () => {
  const prev: ProductWeek = { id: "1", name: "A", startStock: 100, startStockCounted: true, days: { 1: { plan: 50, orders: 80 }, 6: { plan: 0, orders: 20 } } };
  it("weekEndStock rolls the whole week", () => expect(weekEndStock(prev)).toBe(50)); // 100 + 50 - 80 - 20
  it("carries stock over from the previous week whenever there is one (a count never overrides the carry); a first week uses its count", () => {
    const blank: ProductWeek = { id: "1", name: "A", startStock: 0, startStockCounted: false, days: {} };
    expect(startStockOf(blank, prev)).toBe(50);
    expect(startStockOf({ ...blank, startStock: 7, startStockCounted: true }, prev)).toBe(50); // the carry wins; the difference is a warning (count_differs)
    expect(startStockOf({ ...blank, startStock: 7, startStockCounted: true }, undefined)).toBe(7);
    expect(startStockOf(blank, undefined)).toBe(0);
  });

  const sheet = (name: string, id: number, inv: Cell, mon: Cell): { name: string; rows: Cell[][] } => ({
    name,
    rows: [["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1", "Ordersum.", "Plan Sön", "K2"], [id, "Hummus A", inv, 0, 0, mon, 0, 0, 20]],
  });
  it("planForDate: Sunday plan sees Monday's orders on the next sheet and stock carried from last week", () => {
    // week 51 ends at 60 - 10 (Mon) - 20 (Sun) = 30; week 52 has no count, so it starts from 30
    const sheets = [sheet("651", 1, 60, 10), sheet("652", 1, null, 0), sheet("653", 1, 0, 45)];
    const plan = planForDate(sheets, "2026-12-27", () => ({ line: 1 }), 1);
    // stock at Sunday start = 30 (no orders Mon-Sat this week); need 20 + 45 (next Monday) = 65 -> 35
    expect(plan.lines[0].items[0]).toMatchObject({ stock: 30, orders: 20, ordersAhead: 45, cartons: 35 });
    expect(plan.problems).toEqual([]);
  });

  it("planForDate treats a missing next sheet as no orders (no problem reported)", () => {
    const plan = planForDate([sheet("652", 1, 0, 0)], "2026-12-27", () => ({ line: 1 }), 1);
    expect(plan.problems).toEqual([]);
    expect(plan.lines[0].items[0]).toMatchObject({ ordersAhead: 0, cartons: 20 });
  });

  it("planForDate uses recorded production for earlier days", () => {
    const rows = sheet("652", 1, 0, 0).rows;
    rows[1][4] = 100; // "Plan MÅN" = 100 (header index 4)
    const none = planForDate([{ name: "652", rows }], "2026-12-27", () => ({ line: 1 }), 0);
    const actual = planForDate([{ name: "652", rows }], "2026-12-27", () => ({ line: 1 }), 0, "suggestion", { movements: [{ productId: "1", date: "2026-12-21", kind: "production", quantity: 0 }] });
    expect(none.lines[0].items).toHaveLength(0); // plan 100 covers Sunday's 20
    expect(actual.lines[0].items[0]).toMatchObject({ stock: 0, cartons: 20 }); // nothing was really made
  });
});

describe("last block: customers whose names start like a stop word", () => {
  it("keeps Prisma and Totalt Mat as customers, stops at Pris and Utpris", () => {
    const header = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan Lör", "ICA", "Prisma", "Coop", "Totalt Mat", "Pris", "Utpris", "Kg/kartong"];
    const { products } = parseWeekSheet("652", [header, [1, "A", 0, 0, 0, 10, 10, 10, 5, 99, 98, 1.6]]);
    expect(products[0].days[6]).toEqual({ plan: 0, orders: 35 });
  });
});

describe("explainSuggestion", () => {
  const s = { cartons: 184, stock: -58, orders: 126, ordersAhead: 20 };
  it("speaks the UI language", () => {
    expect(explainSuggestion(s, 1)).toBe("Expected stock -58; orders today 126 + next 1 day 20; need 146 - -58 = 184.");
    expect(explainSuggestion(s, 2, "sv")).toBe("Förväntat lager -58; order idag 126 + kommande 2 dagar 20; behov 146 - -58 = 184.");
    expect(explainSuggestion(s, 0, "sv")).toBe("Förväntat lager -58; order idag 126; behov 146 - -58 = 184.");
  });
});

describe("customers whose names merely start like a stop word", () => {
  it("keeps Viktor Deli, Saldo-like and Invest names as customers", () => {
    const header = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan Sön", "ICA", "Viktor Deli", "Coop", "Invest AB", "Vikt"];
    const { products } = parseWeekSheet("652", [header, [1, "A", 0, 0, 0, 1, 2, 4, 8, 1.6]]);
    expect(products[0].days[0]).toEqual({ plan: 0, orders: 15 });
  });
});

describe("stock carries through several weeks without a count", () => {
  const sheet = (name: string, inv: Cell, mon: Cell, plan: Cell = 0): { name: string; rows: Cell[][] } => ({
    name,
    rows: [["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1", "Ordersum.", "Plan Sön", "K2"], [1, "A", inv, 0, plan, mon, 0, 0, 0]],
  });
  it("walks back to the last count (week 50 counted 100, weeks 51 and 52 blank)", () => {
    // 650: 100 - 10 = 90 ; 651: -20 + 0 = 70 ; so week 52 starts at 70
    const sheets = [sheet("650", 100, 10), sheet("651", null, 20), sheet("652", null, 0)];
    const plan = planForDate(sheets, "2026-12-22", () => ({ line: 1 }), 0, "orders");
    expect(plan.lines[0].items).toEqual([]); // nothing to make: orders 0
    const p2 = planForDate([...sheets.slice(0, 2), sheet("652", null, 0)], "2026-12-27", () => ({ line: 1 }), 0, "suggestion");
    expect(p2.problems).toEqual([]);
  });
});

describe("columns dropped after a stop-word header", () => {
  it("reports customer-looking headers after 'Order' instead of silently dropping them", () => {
    const header = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan Lör", "ICA", "Order", "Coop Syd", "Utpris"];
    const { problems } = parseWeekSheet("652", [header, [1, "A", 0, 0, 0, 3, 3, 4, 99]]);
    expect(problems).toEqual([{ kind: "columns_dropped", sheet: "652", after: "Order", columns: ["Coop Syd"] }]);
  });
  it("says nothing when only price/kg columns follow", () => {
    const header = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan Lör", "ICA", "Order", "Utpris", "Kg/kartong"];
    expect(parseWeekSheet("652", [header, [1, "A", 0, 0, 0, 3, 3, 99, 1]]).problems).toEqual([]);
  });
});

describe("columns_dropped is not noise on the real trailing price block", () => {
  // The real layout (made-up numbers): the Saturday block is "Plan Lör", then the weekly "Order" total, then price / sum columns.
  const header = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan Lör", "Order", "Utpris", "Ny pris 20210201", "Summa", "Summa Ny pris", null, "Anmärkning", "Vä", "Kg", "Mån"];
  it("gives no problem for that block", () => {
    const { problems, products } = parseWeekSheet("652", [header, [1, "A", 0, 0, 0, 12, 45.5, 47, 546, 564, null, "x", 3, 1.65, 2]]);
    expect(problems).toEqual([]);
    expect(products[0].days[6]).toEqual({ plan: 0, orders: 0 }); // no Saturday customers at all: 0, correctly
  });
  it("still reports customer-like columns with numbers right after the stop word, before the price block", () => {
    const h = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan Lör", "ICA", "Order", "Viktor Deli", "Coop Syd", "Utpris", "Summa"];
    const { problems } = parseWeekSheet("652", [h, [1, "A", 0, 0, 0, 3, 3, 2, 4, 99, 500]]);
    expect(problems).toEqual([{ kind: "columns_dropped", sheet: "652", after: "Order", columns: ["Viktor Deli", "Coop Syd"] }]);
  });
  it("a customer-looking header with no numbers under it is not reported", () => {
    const h = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan Lör", "ICA", "Order", "Coop Syd", "Utpris"];
    expect(parseWeekSheet("652", [h, [1, "A", 0, 0, 0, 3, 3, null, 99]]).problems).toEqual([]);
  });
});
