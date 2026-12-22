// Optional check against a real order file. Not committed (real customer data):
//   REAL_ORDERS_FILE=/path/to/Orderstock.xlsx npx vitest run tests/real-file.test.ts
import { describe, expect, it } from "vitest";
import { LocalFileSource } from "@/lib/order-source";
import { parseWeekSheet, planForDate, suggestLine } from "@/lib/planning";

const file = process.env.REAL_ORDERS_FILE;

describe.skipIf(!file)("real order file", () => {
  it("reads every week sheet and plans every working day", { timeout: 120_000 }, async () => {
    const { sheets } = await new LocalFileSource(file!).read();
    const weeks = sheets.filter((s) => /^\d{3,4}$/.test(s.name));
    let products = 0, invalid = 0, unknown = new Set<string>(), suggested = 0, planned = 0;
    for (const s of weeks) {
      const parsed = parseWeekSheet(s.name, s.rows);
      expect(parsed.problems.filter((p) => p.kind === "header_missing"), s.name).toEqual([]);
      products += parsed.products.length;
      invalid += parsed.problems.filter((p) => p.kind === "invalid_number").length;
      // Plan date: Monday..Friday of that week. Sheet "250" = 2022 week 50.
      const year = 2020 + Number(s.name.slice(0, -2)), week = Number(s.name.slice(-2));
      const jan4 = new Date(Date.UTC(year, 0, 4));
      const monday = new Date(jan4.getTime() + ((week - 1) * 7 - ((jan4.getUTCDay() + 6) % 7)) * 86400000);
      for (let d = 0; d < 5; d++) {
        const date = new Date(monday.getTime() + d * 86400000).toISOString().slice(0, 10);
        const plan = planForDate(sheets, date, (p) => ({ line: suggestLine(p.name) }), 1);
        expect(plan.problems.filter((p) => p.kind === "sheet_missing" || p.kind === "day_missing"), date).toEqual([]);
        plan.problems.filter((p) => p.kind === "unknown_product").forEach((p) => unknown.add((p as { product: string }).product));
        suggested += plan.totalCartons;
        planned += plan.lines.flatMap((l) => l.items).reduce((t, i) => t + i.plannerPlan, 0);
      }
    }
    console.log({ weeks: weeks.length, productRows: products, invalidCells: invalid, suggested, plannerPlannedSameItems: planned, noLineGuess: [...unknown] });
    expect(weeks.length).toBeGreaterThan(0);
  });
});
