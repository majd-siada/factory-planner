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
  it("calibrates the trigger days too and names the 10 largest cartons errors (at most 10)", () => {
    for (const c of r.calibrated) {
      expect(c.triggerDays).toBeGreaterThanOrEqual(0.5);
      expect(c.triggerDays).toBeLessThanOrEqual(5);
      expect((c.triggerDays * 2) % 1).toBe(0);
    }
    expect(r.topErrors!.length).toBeLessThanOrEqual(10);
    expect(r.topErrors![0]).toMatchObject({ productId: expect.any(String), engine: expect.any(Number), planner: expect.any(Number) });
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

describe("calibration written into the learned store; the report is stored and validated", () => {
  it("applyCalibration writes learned SUGGESTIONS (never over the user's values) and keeps the numbers; the store round-trips through sanitizeSettings", async () => {
    const { learnFromSheets, mergeLearned, applyCalibration, setProductionType } = await import("@/lib/learn");
    const { DEFAULT_LEARN_SETTINGS } = await import("@/lib/learn-types");
    const { sanitizeSettings } = await import("@/lib/settings-validation");
    const r = runBacktest(sheets, { now: NOW });
    let { store } = mergeLearned(null, learnFromSheets(sheets, {}, undefined, DEFAULT_LEARN_SETTINGS, NOW), {}, { now: NOW });
    store = setProductionType(store, "2", "stock"); // the user's value for product 2
    const done = applyCalibration(store, r, NOW);
    expect(done.backtest).toMatchObject({ ranAt: NOW.toISOString(), before: r.before, after: r.after });
    expect((done.backtest as unknown as Record<string, unknown>).calibrated).toBeUndefined();
    const p1 = done.products.find((p) => p.id === "1")!;
    expect(p1.productionType).toMatchObject({ value: "stock", source: "learned" });
    expect(p1.buildDays).toMatchObject({ source: "learned", value: r.calibrated.find((c) => c.productId === "1")!.buildDays });
    expect(done.products.find((p) => p.id === "2")!.productionType).toMatchObject({ value: "stock", source: "user" }); // calibration said "order": the user's value wins
    const back = sanitizeSettings(JSON.parse(JSON.stringify({ learned: done })));
    expect(back.errors).toEqual([]);
    expect(back.settings.learned!.backtest).toEqual(done.backtest);
    // a later learning run keeps the report
    expect(mergeLearned(done, learnFromSheets(sheets, {}, undefined, DEFAULT_LEARN_SETTINGS, NOW), {}, { now: NOW }).store.backtest).toEqual(done.backtest);
    // a broken report is refused with a path
    const bad = JSON.parse(JSON.stringify(done)) as { backtest: { after: { produceAgreement: number } } };
    bad.backtest.after.produceAgreement = 7;
    expect(sanitizeSettings({ learned: bad }).errors).toEqual([{ path: "learned.backtest.after.produceAgreement", code: "range" }]);
  });
});

describe("weeks not filled in yet are left out of the hold-out", () => {
  it("a tail of weeks whose Plan is far below the weeks before is excluded and named", () => {
    const withTail = sheetsFor([{ ...S, at: (w, wd) => (w >= WEEKS - 2 ? { orders: 100, plan: 0 } : S.at(w, wd)) }, O], { weeks: WEEKS, helpers: false });
    const rr = runBacktest(withTail, { now: NOW });
    expect(rr.excludedWeeks).toHaveLength(2);
    expect(rr.holdout.toWeek < rr.excludedWeeks![0]).toBe(true);
    expect(runBacktest(sheets, { now: NOW }).excludedWeeks).toBeUndefined();
  });
});

describe("calibration guard: it must generalise to the weeks it never saw", () => {
  it("the report recommends calibrated / defaults / coverage by the hold-out; applyCalibration writes values only for 'calibrated'", async () => {
    const { learnFromSheets, mergeLearned, applyCalibration } = await import("@/lib/learn");
    const { DEFAULT_LEARN_SETTINGS } = await import("@/lib/learn-types");
    const r = runBacktest(sheets, { now: NOW });
    expect(["calibrated", "defaults", "coverage"]).toContain(r.recommendation);
    const { store } = mergeLearned(null, learnFromSheets(sheets, {}, undefined, DEFAULT_LEARN_SETTINGS, NOW), {}, { now: NOW });
    const kept = applyCalibration(store, { ...r, recommendation: "coverage", calibrated: [{ productId: "1", productionType: "order", buildDays: 9, fridayTarget: 1.4, triggerDays: 1, coverage: false, minNeed: 0 }] }, NOW);
    expect(kept.products).toEqual(store.products); // nothing written
    expect(kept.backtest).toMatchObject({ recommendation: "coverage" });
    const used = applyCalibration(store, { ...r, recommendation: "calibrated", calibrated: [{ productId: "1", productionType: "order", buildDays: 9, fridayTarget: 1.4, triggerDays: 1, coverage: false, minNeed: 0 }] }, NOW);
    expect(used.products.find((p) => p.id === "1")!.buildDays).toMatchObject({ value: 9, source: "learned" });
  });
  it("build days are 1 to 10 in halves (register validation, learned values)", async () => {
    const { validateCell } = await import("@/lib/register-validation");
    for (const [v, ok] of [[1, true], [2.5, true], [10, true], [0.5, false], [2.3, false], [11, false], [0, false]] as const) expect(validateCell("buildDays", v).ok, String(v)).toBe(ok);
  });
});

describe("the old coverage rule is a calibration candidate per product", () => {
  // C: a planner that makes exactly the gap the coverage rule sees: today's orders + tomorrow's against the stock at the start of the day
  const orders = Array.from({ length: WEEKS * 5 }, (_, i) => (i % 5 === 4 ? 40 : 80 + ((i * 7) % 5) * 10));
  const covPlan: { orders: number; plan: number }[] = [];
  let st = 50;
  for (let i = 0; i < orders.length; i++) {
    const next = i % 5 === 4 ? 0 : (orders[i + 1] ?? 0); // the next CALENDAR day (Saturday has no orders)
    const make = Math.max(0, orders[i] + next - st);
    covPlan.push({ orders: orders[i], plan: make });
    st = st + make - orders[i];
  }
  const C: SynthProduct = { id: 5, name: "Hummus Gap 275gx6", opening: 50, at: (w, wd) => covPlan[w * 5 + wd - 1] };
  it("a product whose planner follows the coverage rule is reproduced (agreement ~100 %, same cartons): the calendar trigger + a one-day build IS that rule; a coverage product writes no production type", async () => {
    const { learnFromSheets, mergeLearned, applyCalibration } = await import("@/lib/learn");
    const { DEFAULT_LEARN_SETTINGS } = await import("@/lib/learn-types");
    const sh = sheetsFor([S, O, C], { weeks: WEEKS, helpers: false });
    const rr = runBacktest(sh, { now: NOW });
    const b = rr.byProduct!.find((x) => x.productId === "5")!;
    expect(b.produceAgreement!).toBeGreaterThanOrEqual(0.95);
    expect(Math.abs(b.cartonsEngine - b.cartonsPlanner)).toBeLessThanOrEqual(b.cartonsPlanner * 0.05);
    expect(rr.calibrated.find((c) => c.productId === "1")!.coverage).toBe(false);
    const { store } = mergeLearned(null, learnFromSheets(sh, {}, undefined, DEFAULT_LEARN_SETTINGS, NOW), {}, { now: NOW });
    const forced = { ...rr, recommendation: "calibrated" as const, calibrated: rr.calibrated.map((c) => (c.productId === "5" ? { ...c, coverage: true } : c)) };
    const done = applyCalibration(store, forced, NOW);
    expect(done.products.find((p) => p.id === "5")!.productionType).toMatchObject({ value: null, source: "learned", reliable: false });
    expect(done.products.find((p) => p.id === "1")!.productionType!.value).toBe("stock");
  });
});

describe("a product with too few runs to tune", () => {
  it("keeps its learned parameters but the RULE is still chosen against make to order and the coverage rule (no crash, no invented volume)", () => {
    const R: SynthProduct = { id: 7, name: "Hummus Annan 275gx6", opening: 800, at: (w, wd) => ({ orders: wd >= 2 ? 10 : 0, plan: (w === 3 || w === 40) && wd === 1 ? 2000 : 0 }) };
    const rr = runBacktest(sheetsFor([R, O], { weeks: WEEKS, helpers: false }), { now: NOW });
    const c = rr.calibrated.find((x) => x.productId === "7")!;
    expect(["stock", "order"]).toContain(c.productionType);
    const b = rr.byProduct!.find((x) => x.productId === "7");
    if (b) expect(b.cartonsEngine).toBeLessThanOrEqual(b.cartonsPlanner + 2000);
  });
});

describe("no evidence, no stock building", () => {
  it("a product with almost no history on the older weeks falls back to the coverage rule (a typed value is never demoted)", () => {
    const N: SynthProduct = { id: 8, name: "Hummus Ny 275gx6", opening: 0, at: (w, wd) => (w >= WEEKS - 18 ? { orders: 100, plan: wd === 3 ? 300 : 0 } : {}) };
    const rr = runBacktest(sheetsFor([S, O, N], { weeks: WEEKS, helpers: false }), { now: NOW });
    expect(rr.calibrated.find((c) => c.productId === "8")!.coverage).toBe(true);
    const typed = runBacktest(sheetsFor([S, O, N], { weeks: WEEKS, helpers: false }), { now: NOW, register: { "8": { productionType: "stock" } } });
    expect(typed.calibrated.find((c) => c.productId === "8")!.coverage).toBe(false);
  });
});

describe("a product that exists in one week only never runs away", () => {
  it("orders 210 in one hold-out week and nothing before: the engine's total is about 210, not a multiple (and it is the coverage rule: no evidence)", () => {
    const one: SynthProduct = { id: 9, name: "Falafel Ensam 2kgx2", opening: 0, at: (w, wd) => (w === 60 ? { orders: wd === 2 ? 210 : 0, plan: wd === 1 ? 210 : 0 } : {}) };
    const rr = runBacktest(sheetsFor([O, one], { weeks: 70, helpers: false }), { now: NOW });
    const b = rr.byProduct!.find((x) => x.productId === "9")!;
    expect(b.coverage).toBe(true);
    expect(b.cartonsEngine).toBeLessThanOrEqual(210 + 50);
    expect(b.cartonsPlanner).toBe(210);
  });
});

describe("volume: the engine's cartons come from its OWN stock trajectory", () => {
  it("on the synthetic closed-loop planner the calibrated engine makes about what the planner made (volume is part of the calibration objective)", () => {
    const r2 = runBacktest(sheets, { now: NOW });
    for (const m of [r2.after, r2.trainAfter]) {
      const ratio = m.cartonsEngine / m.cartonsPlanner;
      expect(ratio).toBeGreaterThan(0.75);
      expect(ratio).toBeLessThan(1.25);
    }
  });
});

describe("freeze guards: no line, parameters at the edge of their range", () => {
  it("a product with no line (no register line, no name rule) stays in the numbers on the default line, flagged, counted, with its carton share", () => {
    const X: SynthProduct = { id: 11, name: "Mystisk sak 1kg", at: (w, wd) => ({ orders: 50, plan: wd === 3 ? 100 : 0 }) };
    const rr = runBacktest(sheetsFor([S, O, X], { weeks: WEEKS, helpers: false }), { now: NOW });
    expect(rr.productsWithoutLine).toBe(1);
    const bp = rr.byProduct!.find((b) => b.productId === "11")!;
    expect(bp.line).toBe(1);
    expect(bp.lineDefaulted).toBe(true);
    expect(rr.productsWithoutLineCartonShare!).toBeGreaterThan(0);
    expect(rr.productsWithoutLineCartonShare!).toBeLessThan(1);
    const withLine = runBacktest(sheetsFor([S, O, X], { weeks: WEEKS, helpers: false }), { now: NOW, register: { "11": { line: 3 } } });
    expect(withLine.productsWithoutLine).toBe(0);
    expect(withLine.byProduct!.find((b) => b.productId === "11")!.lineDefaulted).toBeUndefined();
    expect(withLine.byProduct!.map((b) => b.productId)).toContain("11");
  });
  it("edgeDemoted is reported; no product keeps a trigger / build days / Friday target at the top of its range unless the user typed its type", () => {
    const rr = runBacktest(sheets, { now: NOW });
    expect(typeof rr.edgeDemoted).toBe("number");
    for (const c of rr.calibrated) if (!c.coverage) expect(c.triggerDays < 5 && c.buildDays < 10 && c.fridayTarget < 1.5).toBe(true);
    const typed = runBacktest(sheets, { now: NOW, register: { "1": { productionType: "stock" } } });
    expect(typed.calibrated.find((c) => c.productId === "1")!.productionType).toBe("stock"); // a typed type is never demoted
  });
});

describe("recommendation margin, progress", () => {
  it("the margin is half a point (documented constant) and onProgress is called once per product", async () => {
    const { RECOMMENDATION_MARGIN } = await import("@/lib/backtest");
    expect(RECOMMENDATION_MARGIN).toBe(0.005);
    const calls: [number, number][] = [];
    runBacktest(sheets, { now: NOW, onProgress: (d, t) => calls.push([d, t]) });
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls[0][0]).toBe(0);
    expect(new Set(calls.map((c) => c[1])).size).toBe(1);
  });
});
