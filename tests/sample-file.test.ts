import { describe, expect, it } from "vitest";
import path from "node:path";
import { LocalFileSource } from "@/lib/order-source";
import { parseWeekSheet, planForDate, suggestLine } from "@/lib/planning";

// End-to-end check of the real reading path: .xlsx file -> sheets -> plan.
describe("sample order file (real layout, made-up data)", () => {
  const source = new LocalFileSource(path.join(import.meta.dirname, "..", "data", "sample-orders.xlsx"));

  it("has one sheet per week", async () => {
    const wb = await source.read();
    expect(wb.sheets.map((s) => s.name)).toEqual(["651", "652", "701"]);
  });

  it("reads all products with no problems", async () => {
    const sheet = (await source.read()).sheets.find((s) => s.name === "652")!;
    const { products, problems } = parseWeekSheet(sheet.name, sheet.rows);
    expect(problems.filter((p) => p.kind !== "count_differs")).toEqual([]); // a count that differs from the carry is only a warning
    expect(products).toHaveLength(11);
    expect(products.every((p) => Object.keys(p.days).length === 6)).toBe(true); // Mon-Fri + Saturday plan
  });

  it("plans every day of the week without problems when all lines are known", async () => {
    const { sheets } = await source.read();
    for (const date of ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"]) {
      const plan = planForDate(sheets, date, (p) => ({ line: suggestLine(p.name) }), 1);
      expect(plan.problems.filter((p) => p.kind !== "count_differs"), date).toEqual([]);
      for (const l of plan.lines) for (const i of l.items) {
        // the rule never leaves expected demand uncovered
        expect(i.stock + i.cartons, `${date} ${i.product}`).toBeGreaterThanOrEqual(i.orders + i.ordersAhead);
      }
    }
  });
});
