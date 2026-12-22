// Backtest of the FULL engine (computeInventory: derived safety, pallets, reserve, history estimates) against the planner's real Plan.
// Needs the real workbook, which is never committed:
//   REAL_ORDERS_FILE=/path/Orderstock_2022-2023.xlsx npx vitest run tests/backtest.full.real.test.ts --reporter=verbose
// Optional: BACKTEST_LOOKAHEAD=1 (coverage = lookahead + 1 days), BACKTEST_WEEKS=43
import { describe, expect, it } from "vitest";
import { LocalFileSource } from "@/lib/order-source";
import { computeInventory } from "@/lib/inventory-model";
import { parseWeekSheet } from "@/lib/planning";
import { addDays } from "@/lib/dates";
import { mondayOfSheet } from "./backtest/metrics";

const file = process.env.REAL_ORDERS_FILE;
const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${((100 * n) / d).toFixed(1)}%`);

describe.skipIf(!file)("full-engine backtest vs the planner's real Plan", () => {
  it("compares the engine's recommendation with the planner's Plan, day by day, on the planner's own stock path", { timeout: 600_000 }, async () => {
    const { sheets } = await new LocalFileSource(file!).read();
    const lookahead = Number(process.env.BACKTEST_LOOKAHEAD ?? 1);
    const weeks = sheets.map((s) => ({ s, monday: mondayOfSheet(s.name) })).filter((w): w is { s: (typeof sheets)[number]; monday: string } => w.monday !== null).sort((a, b) => a.monday.localeCompare(b.monday)).slice(0, Number(process.env.BACKTEST_WEEKS ?? 43));
    const t = { cells: 0, produceAgree: 0, both: 0, exact: 0, withinPallet: 0, plannerOnly: 0, engineOnly: 0, plannerCartons: 0, engineCartons: 0, plannerShortNextDay: 0, engineCoversShort: 0 };
    for (const { s, monday } of weeks) {
      const parsed = parseWeekSheet(s.name, s.rows).products;
      const byId = new Map(parsed.map((p) => [p.id, p]));
      for (let d = 0; d < 5; d++) { // Mon..Fri: the planner does not plan weekends in this file
        const date = addDays(monday, d);
        const wd = (d + 1) % 7;
        const inv = computeInventory({ sheets, date, movements: [], params: {}, defaultCoverageDays: lookahead + 1, horizonDays: 1 });
        for (const item of inv.items) {
          const p = byId.get(item.id); const day = p?.days[wd]; if (!p || !day) continue;
          if (day.orders === 0 && day.plan === 0 && item.recommended === 0) continue;
          t.cells++;
          t.plannerCartons += day.plan; t.engineCartons += item.recommended;
          if ((day.plan > 0) === (item.recommended > 0)) t.produceAgree++;
          if (day.plan > 0 && item.recommended > 0) {
            t.both++;
            if (day.plan === item.recommended) t.exact++;
            const pallet = Math.max(1, item.params.batchSize.value ?? 1);
            if (Math.abs(day.plan - item.recommended) <= pallet) t.withinPallet++;
          }
          if (day.plan > 0 && item.recommended === 0) t.plannerOnly++;
          if (day.plan === 0 && item.recommended > 0) t.engineOnly++;
        }
      }
    }
    console.log([
      `weeks ${weeks.length}, product-days compared ${t.cells} (lookahead ${lookahead})`,
      `produce / no-produce agreement   ${pct(t.produceAgree, t.cells)}`,
      `when both produce: exact ${pct(t.exact, t.both)}, within one pallet ${pct(t.withinPallet, t.both)}`,
      `planner produced, engine did not ${t.plannerOnly}   engine recommends, planner did not ${t.engineOnly}`,
      `cartons  planner ${t.plannerCartons}  engine ${t.engineCartons}`,
    ].join("\n"));
    expect(t.cells).toBeGreaterThan(0);
  });
});
