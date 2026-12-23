// QA stock building: the day convention of the planner's workbook (verified on the real file: 97.3 % of 25,334 day transitions exact):
//   saldo(D) = saldo(D-1) + plan(D-1) - orders(D)   i.e. the Plan of day D-1 is available on day D, NOT on day D itself.
import { describe, expect, it } from "vitest";
import { computeInventory } from "@/lib/inventory-model";
import type { Cell } from "@/lib/planning";

const DAYS = ["MÅN", "TIS", "ONS", "TOR", "FRE", "LÖR", "SÖN"];
function sheet(inv: number, orders: number[], plan: number[]) {
  const header: Cell[] = ["Artikelnr", "Artikel", "Inv. Jeeves"];
  DAYS.forEach((d, i) => { if (i < 5) header.push("Ordersum."); header.push("Saldo", `Plan ${d}`, "K"); });
  const row: Cell[] = [1, "Hummus Alfa 275gx6", inv];
  DAYS.forEach((_, i) => { if (i < 5) row.push(0); row.push(0, plan[i] ?? 0, orders[i] ?? 0); });
  return [{ name: "652", rows: [["", "", ""], ["", "", ""], ["", "", ""], header, row] as Cell[][] }];
}
const run = (date: string, inv: number, orders: number[], plan: number[]) => computeInventory({ sheets: sheet(inv, orders, plan), date, movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 5 } as Parameters<typeof computeInventory>[0]).items[0];

describe("day convention: Plan on Monday reaches Tuesday's saldo, not Monday's", () => {
  it("the stock roll follows the planner: Monday's Plan is in Tuesday's opening stock (inv 0, Mon orders 100, Plan Mon 500 -> Tuesday starts at 400)", () => {
    expect(run("2026-12-22", 0, [100, 300], [500]).onHand).toBe(400);
    expect(run("2026-12-22", 0, [0, 300], [500]).onHand).toBe(500);
    expect(run("2026-12-23", 0, [0, 300], [500]).onHand).toBe(200); // Wednesday: 0 + 500 - 300
  });
  it("Monday's Plan covers Tuesday's orders (planned stock never goes below zero)", () => {
    const x = run("2026-12-21", 0, [0, 300], [500]);
    expect(Math.min(...x.series.withPlan)).toBeGreaterThanOrEqual(0);
  });
  // The planner's saldo after Monday's orders is -100 (Monday's Plan is not there yet). The engine's projection counts the same day's Plan against the
  // same day's orders: end-of-day Monday = 400. Back end audits this one-day offset (contract "Day convention").
  it.fails("the projection does not use Monday's Plan for Monday's orders: planner saldo(Mon) = 0 - 100 = -100 (series.withPlan[0] must be -100)", () => {
    expect(run("2026-12-21", 0, [100], [500]).series.withPlan[0]).toBe(-100);
  });
  it.fails("the same, for a Plan on Tuesday: Monday saldo -100 and Tuesday saldo = -100 + 0 - 0 (Tuesday's Plan reaches Wednesday)", () => {
    const x = run("2026-12-21", 0, [100], [0, 500]);
    expect([x.series.withPlan[0], x.series.withPlan[1], x.series.withPlan[2]]).toEqual([-100, -100, 400]);
  });
});

// ---- the opening stock of a week (found on the real 2026-2027 file) -------------------------------------------------------------------------
// The sheet's own Saldo(Monday) follows the CARRY (last week's saldo + its last Plan - Monday's orders) on 97 % of Mondays (2688 of 2763 cells where
// "Inv. Jeeves" is 0, 246 of 250 where it is > 0); the "Inv. Jeeves" cell is a 0 filler on 92 % of the Mondays that have a value (2763 of 3013). The engine
// treats ANY non-blank cell, 0 included, as a count and restarts from it, wiping the carried stock.
import { buildKpiResponse } from "@/lib/plan-engine";
describe("opening stock of a week: a 0 in the 'Inv. Jeeves' cell must not wipe the stock carried over from last week", () => {
  const week = (name: string, inv: Cell, orders: number[], plan: number[] = []) => sheet(0, orders, plan).map((s) => ({ ...s, name, rows: s.rows.map((r, i) => (i === 4 ? [r[0], r[1], inv, ...r.slice(3)] : r)) }))[0];
  it.fails("week 651 ends with 90 in stock; week 652 has Inv. Jeeves = 0 and Monday orders 50 -> no shortage (the sheet's saldo is 90 - 50 = 40)", () => {
    const sheets = [week("651", 100, [10]), week("652", 0, [50])];
    expect(buildKpiResponse({ sheets, from: "2026-12-21", to: "2026-12-25", lang: "en" }).shortages.count).toBe(0);
  });
  it("a blank cell carries the stock over (already true)", () => {
    const sheets = [week("651", 100, [10]), week("652", null, [50])];
    expect(buildKpiResponse({ sheets, from: "2026-12-21", to: "2026-12-25", lang: "en" }).shortages.count).toBe(0);
  });
});
