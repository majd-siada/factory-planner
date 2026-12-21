import { describe, expect, it } from "vitest";
import { addDays, factoryNow, isoWeek, isoWeekYear, nextWorkingDay } from "@/lib/dates";
import { parseCartons, parseWeekSheet, planForDate, planHeaderDay, suggest, suggestLine, weekSheetNames, type Cell, type ProductWeek } from "@/lib/planning";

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
    expect(products[0]).toEqual({
      id: "194101",
      name: "Hummus Original 275gx6",
      startStock: 2781,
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

describe("suggest (orders minus expected stock)", () => {
  const p: ProductWeek = {
    id: "1", name: "X", startStock: 100,
    days: { 1: { plan: 0, orders: 80 }, 2: { plan: 0, orders: 50 }, 3: { plan: 40, orders: 30 }, 4: { plan: 0, orders: 20 } },
  };

  it("Monday: stock covers the day, look-ahead adds Tuesday", () => {
    expect(suggest(p, 1, 0)).toEqual({ cartons: 0, stock: 100, orders: 80, ordersAhead: 0, plannerPlan: 0 });
    expect(suggest(p, 1, 1)).toEqual({ cartons: 30, stock: 100, orders: 80, ordersAhead: 50, plannerPlan: 0 }); // 80+50-100
  });

  it("Tuesday: stock is start + earlier plans - earlier orders", () => {
    expect(suggest(p, 2, 0).stock).toBe(20); // 100 - 80
    expect(suggest(p, 2, 0).cartons).toBe(30); // 50 - 20
  });

  it("shows what the planner already wrote", () => {
    expect(suggest(p, 3, 1)).toEqual({ cartons: 80, stock: -30, orders: 30, ordersAhead: 20, plannerPlan: 40 }); // 30+20-(-30)
  });

  it("look-ahead stops at the end of the week and works on weekends", () => {
    expect(suggest(p, 4, 3).ordersAhead).toBe(0);
    // Sunday is the last day of the ISO week: no orders, but the week ended 40 short
    expect(suggest(p, 0, 1)).toMatchObject({ cartons: 40, stock: -40, orders: 0, ordersAhead: 0 });
  });

  it("rounds part cartons up", () => {
    expect(suggest({ ...p, startStock: 99.5, days: { 1: { plan: 0, orders: 100 } } }, 1, 0).cartons).toBe(1);
  });
});

describe("planForDate", () => {
  const sheets = [{ name: "652", rows: week }];
  const lines: Record<string, 1 | 2 | 3 | 4> = { "194101": 1, "194091": 1 };

  it("picks the week sheet by date and groups suggestions by line", () => {
    const plan = planForDate(sheets, "2026-12-22", (p) => ({ line: lines[p.id], brand: "Sevan" }), 0); // Tuesday
    expect(plan.lines[0].items).toEqual([
      { id: "194101", product: "Hummus Original 275gx6", cartons: 0, stock: 2887, orders: 576, ordersAhead: 0, plannerPlan: 432, quantity: 0, info: { line: 1, brand: "Sevan" } },
      { id: "194091", product: "Hummus Rödbeta 150gx6", cartons: 184, stock: -58, orders: 126, ordersAhead: 0, plannerPlan: 0, quantity: 184, info: { line: 1, brand: "Sevan" } },
    ]);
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
    expect(plan.problems.filter((p) => p.kind === "unknown_product")).toHaveLength(2); // hummus x2; falafel has no orders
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
    ["Sevan Vitlök Pressad Färsk 1kgx2", 3],
    ["Fafas Ambasås 1kgX6", 3],
    ["Ompackning Oliver 1kg", 4],
    ["Something else", undefined],
  ])("%s -> %j", (name, line) => expect(suggestLine(name)).toBe(line));
});
