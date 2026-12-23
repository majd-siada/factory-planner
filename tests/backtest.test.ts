// The backtest harness on a synthetic workbook (made up in the test; the real-file calibration is tests/backtest.calibrate.real.test.ts).
import { describe, expect, it } from "vitest";
import { runBacktest } from "@/lib/backtest";
import { NOW, sheetsFor, type SynthProduct } from "./helpers/learn-workbook";

let seed = 5;
const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
// Stock builder: orders about 100 a day, Plan 250 on Wednesday and Friday.  Order product: Tuesday's order of 300 is made on Monday.
// A closed-loop planner: on Wednesday and Friday it makes a pallet of 250 when the stock after the day's orders is below 300 (about 3 order-days).
const WEEKS = 70;
const plan: { orders: number; plan: number }[] = [];
let stockNow = 500;
for (let w = 0; w < WEEKS; w++)
  for (let wd = 1; wd <= 5; wd++) {
    const orders = Math.round(80 + rnd() * 40);
    const saldo = stockNow - orders;
    const made = (wd === 3 || wd === 5) && saldo < 300 ? 250 : 0;
    plan[w * 5 + wd - 1] = { orders, plan: made };
    stockNow = saldo + made;
  }
const S: SynthProduct = { id: 1, name: "Hummus Lager 275gx6", at: (w, wd) => plan[w * 5 + wd - 1] };
const O: SynthProduct = { id: 2, name: "Hummus Order 275gx6", opening: 0, at: (_w, wd) => ({ orders: wd === 2 ? 300 : 0, plan: wd === 1 ? 300 : 0 }) };
const sheets = sheetsFor([S, O], { weeks: WEEKS, helpers: false });

describe("backtest and calibration", () => {
  const t0 = Date.now();
  const r = runBacktest(sheets, { now: NOW });
  const ms = Date.now() - t0;
  it("splits the weeks: calibrated on the older ones, judged on the most recent 20 (they never overlap)", () => {
    expect(r.holdout.fromWeek > r.train.toWeek).toBe(true);
    expect(r.after.n).toBeGreaterThan(0);
    expect(r.trainAfter.n).toBeGreaterThan(r.after.n);
    expect(ms).toBeLessThan(10_000);
  });
  it("reports produce agreement, share within one pallet / 20 %, shortage and excess rates and cartons engine vs planner, before and after", () => {
    for (const m of [r.before, r.after, r.trainBefore, r.trainAfter, r.defaults]) {
      expect(Object.keys(m).sort()).toEqual(["cartonsEngine", "cartonsPlanner", "excessRate", "n", "plannerExcessRate", "plannerShortageRate", "produceAgreement", "shortageRate", "within20pct", "withinOnePallet"]);
      expect(m.produceAgreement).toBeGreaterThanOrEqual(0);
      expect(m.produceAgreement).toBeLessThanOrEqual(1);
    }
    expect(r.after.cartonsPlanner).toBe(r.before.cartonsPlanner); // the same days, the same planner
  });
  it("the stock-build rule with calibrated parameters agrees with the planner better than the old coverage rule, on the hold-out weeks too", () => {
    expect(r.after.produceAgreement!).toBeGreaterThan(r.before.produceAgreement!);
    expect(r.trainAfter.produceAgreement!).toBeGreaterThan(r.trainBefore.produceAgreement!);
    expect(Math.abs(r.trainAfter.produceAgreement! - r.after.produceAgreement!)).toBeLessThan(0.15); // no big gap between the weeks it was fitted on and the ones it was not
  });
  it("calibration picks a type per product (stock builder = stock, Monday-for-Tuesday product = order) and reports it by type", () => {
    expect(r.calibrated.find((c) => c.productId === "1")!.productionType).toBe("stock");
    expect(r.calibrated.find((c) => c.productId === "2")!.productionType).toBe("order");
    expect(r.byType.order.n).toBeGreaterThan(0);
    expect(r.byType.stock.n).toBeGreaterThan(0);
    expect(r.byType.order.produceAgreement).toBe(1);
  });
  it("breaks the numbers down per line", () => {
    expect(Object.keys(r.byLine)).toEqual(["1"]);
    expect(r.byLine[1]!.n).toBe(r.after.n);
  });
  it("is deterministic and never reads the hold-out weeks for the calibration (changing them leaves the calibrated parameters unchanged)", () => {
    const other = sheetsFor([{ ...S, at: (w, wd) => (w >= WEEKS - 20 ? { orders: 500, plan: 0 } : S.at(w, wd)) }, O], { weeks: WEEKS, helpers: false });
    const r2 = runBacktest(other, { now: NOW });
    expect(r2.calibrated).toEqual(r.calibrated);
    expect(runBacktest(sheets, { now: NOW })).toEqual(r);
  });
});
