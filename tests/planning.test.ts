import { describe, expect, it } from "vitest";
import { addDays, factoryNow, isoWeek, nextWorkingDay } from "@/lib/dates";
import { buildPlan, parseCartons, parseDaySheet, planForWeekday, findDaySheet } from "@/lib/planning";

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
});

describe("parseCartons", () => {
  it.each([
    [null, 0],
    ["", 0],
    [0, 0],
    [12, 12],
    [" 40 ", 40],
    ["1 200", 1200],
    [-3, null],
    [2.5, null],
    ["abc", null],
    [true, null],
  ])("%j -> %j", (input, out) => expect(parseCartons(input as never)).toBe(out));
});

const sheet = [
  ["Produkt", "Butik Norr", "Grossist Syd", "Café Väst", "Producerat"],
  ["Hummus 500 g", 100, 50, 30, null],
  ["Falafel 1 kg", 20, null, 0, 5],
  ["Vitlökssås 300 ml", null, null, null, null],
];

describe("parseDaySheet", () => {
  it("sums cartons per product across customers and reads produced", () => {
    const { totals, problems } = parseDaySheet("Måndag", sheet);
    expect(problems).toEqual([]);
    expect(totals).toEqual([
      { product: "Hummus 500 g", ordered: 180, produced: 0 },
      { product: "Falafel 1 kg", ordered: 20, produced: 5 },
      { product: "Vitlökssås 300 ml", ordered: 0, produced: 0 },
    ]);
  });

  it("works without a produced column", () => {
    const { totals } = parseDaySheet("Mon", [["", "A", "B"], ["X", 1, 2]]);
    expect(totals).toEqual([{ product: "X", ordered: 3, produced: 0 }]);
  });

  it("merges a product listed twice", () => {
    const { totals } = parseDaySheet("Mon", [["", "A"], ["X", 1], ["X", 4]]);
    expect(totals).toEqual([{ product: "X", ordered: 5, produced: 0 }]);
  });

  it("skips blank rows and leading empty rows", () => {
    const { totals } = parseDaySheet("Mon", [[], [null, null], ["", "A"], ["", 9], ["X", 2]]);
    expect(totals).toEqual([{ product: "X", ordered: 2, produced: 0 }]);
  });

  it("reports invalid numbers with Excel row number and counts them as 0", () => {
    const { totals, problems } = parseDaySheet("Mon", [["", "A", "B"], ["X", "ten", 3], ["Y", -1, 2]]);
    expect(totals[0].ordered).toBe(3);
    expect(problems).toEqual([
      { kind: "invalid_number", row: 2, product: "X", column: "A", value: "ten" },
      { kind: "invalid_number", row: 3, product: "Y", column: "A", value: "-1" },
    ]);
  });

  it("reports a missing header", () => {
    expect(parseDaySheet("Mon", []).problems).toEqual([{ kind: "header_missing", sheet: "Mon" }]);
    expect(parseDaySheet("Mon", [["Produkt"]]).problems).toEqual([{ kind: "header_missing", sheet: "Mon" }]);
  });
});

describe("buildPlan", () => {
  const lines = { "Hummus 500 g": 1, "Falafel 1 kg": 2 } as const;

  it("subtracts produced, groups by line and skips zero rows", () => {
    const plan = buildPlan(parseDaySheet("Mon", sheet).totals, { ...lines, "Vitlökssås 300 ml": 3 });
    expect(plan.lines).toEqual([
      { line: 1, items: [{ product: "Hummus 500 g", cartons: 180 }] },
      { line: 2, items: [{ product: "Falafel 1 kg", cartons: 15 }] },
      { line: 3, items: [] },
      { line: 4, items: [] },
    ]);
    expect(plan.totalCartons).toBe(195);
    expect(plan.problems).toEqual([]);
  });

  it("warns when produced exceeds ordered and plans 0", () => {
    const plan = buildPlan([{ product: "Hummus 500 g", ordered: 10, produced: 12 }], lines);
    expect(plan.totalCartons).toBe(0);
    expect(plan.problems).toEqual([{ kind: "produced_exceeds", product: "Hummus 500 g", ordered: 10, produced: 12 }]);
  });

  it("flags a product with no line and leaves it out of the plan", () => {
    const plan = buildPlan([{ product: "New dip", ordered: 7, produced: 0 }], lines);
    expect(plan.totalCartons).toBe(0);
    expect(plan.problems).toEqual([{ kind: "unknown_product", product: "New dip" }]);
    expect(plan.products).toEqual(["New dip"]);
  });
});

describe("planForWeekday", () => {
  const sheets = [
    { name: "Måndag", rows: sheet },
    { name: " TISDAG ", rows: [["", "A"], ["Hummus 500 g", 7]] },
  ];

  it("finds sheets by Swedish or English weekday name, ignoring case and spaces", () => {
    expect(findDaySheet(sheets, 2)?.name).toBe(" TISDAG ");
    expect(findDaySheet([{ name: "Thursday" }], 4)?.name).toBe("Thursday");
    expect(findDaySheet([{ name: "Lördag" }], 6)?.name).toBe("Lördag");
    expect(findDaySheet([{ name: "Söndag" }, { name: "Sunday" }], 0)?.name).toBe("Söndag");
    expect(findDaySheet([{ name: "Fredag" }], 5)?.name).toBe("Fredag");
  });

  it("plans only the requested day", () => {
    const plan = planForWeekday(sheets, 2, { "Hummus 500 g": 1 });
    expect(plan.totalCartons).toBe(7);
  });

  it("reports a missing day sheet", () => {
    const plan = planForWeekday(sheets, 3, {});
    expect(plan.problems).toEqual([{ kind: "sheet_missing", sheet: "onsdag" }]);
  });
});
