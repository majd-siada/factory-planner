// Calibration on the REAL workbook: runs only when REAL_ORDERS_FILE points to it (the file never enters git; nothing from it is written anywhere but the console).
// REAL_ORDERS_FILE=/path/to/Orderstock.xlsx npx vitest run tests/backtest.calibrate.real.test.ts
// Prints aggregate numbers only (agreement, rates, cartons): before = the old coverage rule, after = the stock-build rule calibrated on the older weeks,
// both on the OLDER weeks and on the most recent 20 weeks it never saw.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { runBacktest } from "@/lib/backtest";
import { parseWorkbook } from "@/lib/order-source";
import type { Metrics } from "@/lib/stock-build-types";

vi.setConfig({ testTimeout: 900_000 });
const file = process.env.REAL_ORDERS_FILE;
const pct = (x: number | null) => (x === null ? "-" : `${(x * 100).toFixed(1)}%`);
const row = (name: string, m: Metrics) => `${name.padEnd(16)} n=${String(m.n).padEnd(7)} produce ${pct(m.produceAgreement).padEnd(7)} within 1 pallet ${pct(m.withinOnePallet).padEnd(7)} within 20% ${pct(m.within20pct).padEnd(7)} short ${pct(m.shortageRate)} (planner ${pct(m.plannerShortageRate)}) excess ${pct(m.excessRate)} (planner ${pct(m.plannerExcessRate)}) cartons engine ${m.cartonsEngine} planner ${m.cartonsPlanner}`;

describe.skipIf(!file)("backtest calibration on the real workbook", () => {
  it("replays the history, calibrates on the older weeks and reports train AND hold-out numbers", async () => {
    const sheets = await parseWorkbook(readFileSync(file!));
    const t = Date.now();
    const r = runBacktest(sheets, { holdoutWeeks: 20 });
    const lines = [
      `weeks: train ${r.train.fromWeek}..${r.train.toWeek}, hold-out ${r.holdout.fromWeek}..${r.holdout.toWeek}; ${r.calibrated.length} products; ${Date.now() - t} ms`,
      row("train before", r.trainBefore),
      row("train defaults", r.trainDefaults),
      row("train after", r.trainAfter),
      row("HOLD-OUT before", r.before),
      row("HOLD-OUT defaults", r.defaults),
      row("HOLD-OUT after", r.after),
      row("by type: stock", r.byType.stock),
      row("by type: order", r.byType.order),
      ...Object.entries(r.byLine).map(([line, m]) => row(`line ${line}`, m!)),
      `cartons engine / planner per line (hold-out): ${Object.entries(r.byLine).map(([line, m]) => `${line}: ${m!.cartonsPlanner ? (m!.cartonsEngine / m!.cartonsPlanner).toFixed(2) : "-"}x`).join(", ")}; per type: stock ${r.byType.stock.cartonsPlanner ? (r.byType.stock.cartonsEngine / r.byType.stock.cartonsPlanner).toFixed(2) : "-"}x, order ${r.byType.order.cartonsPlanner ? (r.byType.order.cartonsEngine / r.byType.order.cartonsPlanner).toFixed(2) : "-"}x`,
      `recommendation: ${r.recommendation}; excluded tail weeks: ${(r.excludedWeeks ?? []).join(",") || "none"}`,
      ...(r.topErrors ?? []).map((t, i) => `top error #${i + 1}: ${t.productionType} line ${t.line} engine ${t.engine} planner ${t.planner} (${t.planner ? (t.engine / t.planner).toFixed(2) : "-"}x)`), // product ids are left out on purpose
      `types: ${r.calibrated.filter((c) => c.productionType === "stock").length} stock, ${r.calibrated.filter((c) => c.productionType === "order").length} order`,
    ];
    process.stderr.write(`\n${lines.join("\n")}\n`);
    expect(r.after.n).toBeGreaterThan(0);
    expect(r.holdout.fromWeek > r.train.toWeek).toBe(true);
  });
});
