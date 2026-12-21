// Backtest on the real 2022-23 workbook (43 weeks). Not run without the file; the file is never committed.
//   REAL_ORDERS_FILE=/path/to/Orderstock_2022-2023.xlsx npx vitest run tests/backtest.real.test.ts --reporter=verbose
// Optional: BACKTEST_WEEKS=43 BACKTEST_COVERAGE=2
import { describe, expect, it } from "vitest";
import { LocalFileSource } from "@/lib/order-source";
import { buildSeries, replay } from "./backtest/metrics";
import { referenceEngine, engine } from "./backtest/engine-adapter";

const file = process.env.REAL_ORDERS_FILE;
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

describe.skipIf(!file)("backtest vs the planner's real Plan", () => {
  it("replays the weeks and reports match, shortage and excess rates", async () => {
    const { sheets } = await new LocalFileSource(file!).read();
    const series = buildSeries(sheets, Number(process.env.BACKTEST_WEEKS ?? 43));
    expect(series.length).toBeGreaterThan(0);
    const eng = process.env.BACKTEST_COVERAGE ? referenceEngine(Number(process.env.BACKTEST_COVERAGE)) : engine;
    const m = replay(series, eng);
    console.log(
      [
        `products ${series.length}, product-days ${m.productDays}`,
        `produce/no-produce agreement  ${pct(m.produceAgreement)}`,
        `exact quantity match          ${pct(m.exactMatch)}`,
        `within one batch              ${pct(m.withinOneBatch)}`,
        `shortage rate  planner ${pct(m.plannerShortageRate)}  engine ${pct(m.engineShortageRate)}`,
        `excess rate    planner ${pct(m.plannerExcessRate)}  engine ${pct(m.engineExcessRate)}`,
        `cartons        planner ${m.plannerCartons}  engine ${m.engineCartons}`,
      ].join("\n"),
    );
    // Sanity only, not a pass/fail on quality: rates are probabilities.
    for (const v of [m.produceAgreement, m.exactMatch, m.withinOneBatch, m.plannerShortageRate, m.engineShortageRate]) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});
