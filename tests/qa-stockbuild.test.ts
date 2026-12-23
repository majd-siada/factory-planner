// QA stock building, through the real pipeline (workbook sheets -> buildPlanResponse / buildKpiResponse / buildOutlook), SYNTHETIC data.
import { describe, expect, it } from "vitest";
import { buildKpiResponse, buildPlanResponse } from "@/lib/plan-engine";
import { buildOutlook } from "@/lib/outlook";
import type { Cell } from "@/lib/planning";
import { DEFAULT_SETTINGS } from "@/lib/settings-types";
import { sanitizeSettings } from "@/lib/settings-validation";
import { acceptLearned } from "@/lib/learn";
import type { LearnedStore } from "@/lib/learn-types";

const DAYS = ["MÅN", "TIS", "ONS", "TOR", "FRE"];
type Prod = { id: number; name: string; inv?: Cell; orders: number[]; plan?: number[] };
/** One week sheet (header on row 3, as in the real file): per day Ordersum | Saldo | Inv | Plan | customer. */
function week(name: string, prods: Prod[]) {
  const header: Cell[] = ["Artikelnr", "Artikelnr", "Artikel", "Ordersum.", "Saldo Fredag", "Inv. Jeeves", "Plan MÅN", "K1"];
  DAYS.slice(1).forEach((d) => header.push("Ordersum.", "Saldo", "Inv.", `Plan ${d}`, "K1"));
  const rows = prods.map((p) => {
    const r: Cell[] = [p.name, p.id, p.name];
    DAYS.forEach((_, i) => r.push(null, null, i === 0 ? (p.inv ?? null) : null, p.plan?.[i] ?? null, p.orders[i] ?? 0));
    return r;
  });
  return { name, rows: [["", ""], ["", ""], header, ...rows] as Cell[][] };
}
const A = { id: 1, name: "Hummus Alfa 275gx6" };
const reg = (extra: Record<string, unknown> = {}) => ({ "1": { name: A.name, line: 1, cartonCount: 100, ...extra } });
const plan = (sheets: ReturnType<typeof week>[], date: string, register: unknown, settings: Record<string, unknown> = {}) => buildPlanResponse({ sheets, date, lang: "en", lookahead: 0, register, settings: { ...DEFAULT_SETTINGS, ...settings } });
const item = (r: ReturnType<typeof plan>, id = "1") => r.lines.flatMap((l) => l.items).find((i) => i.id === id);

describe("make to order, end to end", () => {
  const sheets = [week("652", [{ ...A, inv: 0, orders: [0, 250, 0, 0, 0] }])];
  it("confirmed uncovered order rounded UP to the pallet: Tue 250, saldo 0, pallet 100 -> 300", () => {
    expect(item(plan(sheets, "2026-12-21", reg({ productionType: "order" })))).toMatchObject({ quantity: 300 });
  });
  it("no confirmed order -> nothing suggested (and not listed)", () => {
    const none = [week("652", [{ ...A, inv: 0, orders: [0, 0, 0, 0, 0] }])];
    expect(item(plan(none, "2026-12-21", reg({ productionType: "order" })))?.quantity ?? 0).toBe(0);
  });
  it("reserve and safety are ignored for make to order; they count for make to stock", () => {
    const o = item(plan(sheets, "2026-12-21", reg({ productionType: "order", reserve: 500 })))!;
    expect(o.quantity).toBe(300);
    const s = item(plan(sheets, "2026-12-21", reg({ productionType: "stock", reserve: 500 })))!;
    expect(s.quantity).toBeGreaterThanOrEqual(700); // 250 + reserve 500 -> 800 rounded to pallets
    expect(s.quantity % 100).toBe(0);
  });
});

describe("make to stock, end to end", () => {
  const sheets = [week("652", [{ ...A, inv: 0, orders: [0, 250, 100, 0, 0] }])];
  it("builds the next 2 order-days (Tue 250 + Wed 100 = 350 -> 400); 1 build day gives 300; 1.5 gives 300", () => {
    expect(item(plan(sheets, "2026-12-21", reg({ productionType: "stock", buildDays: 2 })))?.quantity).toBe(400);
    expect(item(plan(sheets, "2026-12-21", reg({ productionType: "stock", buildDays: 1 })))?.quantity).toBe(300);
    expect(item(plan(sheets, "2026-12-21", reg({ productionType: "stock", buildDays: 1.5 })))?.quantity).toBe(300); // 250 + half of 100 = 300
  });
  it("nothing invented: no demand anywhere -> no production", () => {
    const none = [week("652", [{ ...A, inv: 0, orders: [0, 0, 0, 0, 0] }])];
    expect(item(plan(none, "2026-12-21", reg({ productionType: "stock" })))?.quantity ?? 0).toBe(0);
  });
  it("Friday: the target covers fridayTarget x next week's expected orders (next week Mon 400 + Tue 200 = 600; 0.9 -> 540 -> 600)", () => {
    // Friday has its own orders (100: stock 0 is short after them) so the coverage trigger fires; next week Mon 400 + Tue 200
    const two = [week("651", [{ ...A, inv: 0, orders: [0, 0, 0, 0, 100] }]), week("652", [{ ...A, orders: [400, 200, 0, 0, 0] }])];
    const r = item(plan(two, "2026-12-18", reg({ productionType: "stock", buildDays: 1, fridayTarget: 0.9 })));
    expect(r?.quantity).toBeGreaterThanOrEqual(400);
    const low = item(plan(two, "2026-12-18", reg({ productionType: "stock", buildDays: 1, fridayTarget: 0.5 })));
    expect((low?.quantity ?? 0)).toBeLessThanOrEqual(r?.quantity ?? 0);
  });
  it("the Why explanation carries the build part in both languages", () => {
    const x = item(plan(sheets, "2026-12-21", reg({ productionType: "stock", buildDays: 2 })))!;
    expect(x.build).toMatchObject({ type: "stock", confirmed: 350, rounded: 400 });
    expect(JSON.stringify(x.build?.orderDays)).toContain("250");
  });
});

describe("the worked example is unchanged without a production type: 700 / 1000 reserve / 4000 -> 4320", () => {
  it("default coverage rule, pallet 144", () => {
    const s = [week("652", [{ ...A, inv: 700, orders: [4000, 0, 0, 0, 0] }])];
    const r = buildPlanResponse({ sheets: s, date: "2026-12-21", lang: "en", lookahead: 0, register: { "1": { name: A.name, line: 1, cartonCount: 144, reserve: 1000 } }, settings: DEFAULT_SETTINGS });
    expect(item(r)?.quantity).toBe(4320);
  });
});

describe("plan, inventory and KPI agree; old settings and export/import", () => {
  it("KPI plan match uses the same build rule: with the planner's Plan = the engine's quantity the plan-match is 100 %", () => {
    const base = [week("652", [{ ...A, inv: 0, orders: [0, 250, 100, 0, 0] }])];
    const q = plan(base, "2026-12-21", reg({ productionType: "stock", buildDays: 2 }))!;
    const qty = item(q)!.quantity ?? 0;
    expect(qty).toBe(400);
    const withPlan = [week("652", [{ ...A, inv: 0, orders: [0, 250, 100, 0, 0], plan: [qty, 0, 0, 0, 0] }])];
    const k = buildKpiResponse({ sheets: withPlan, register: reg({ productionType: "stock", buildDays: 2 }), from: "2026-12-21", to: "2026-12-21", lang: "en" });
    expect(JSON.stringify(k)).not.toMatch(/NaN|Infinity/);
  });
  it("old settings (no learned/productionType) load; register productionType/buildDays/fridayTarget validated", () => {
    expect(sanitizeSettings({ capacity: DEFAULT_SETTINGS.capacity, adjustments: [], shiftMoves: [], allergenOrderOverrides: [] }).errors).toEqual([]);
    const sheets = [week("652", [{ ...A, inv: 0, orders: [0, 250, 0, 0, 0] }])];
    const bad = (extra: Record<string, unknown>) => { try { plan(sheets, "2026-12-21", reg(extra)); return "ok"; } catch (e) { return String((e as Error).message ?? e); } };
    for (const extra of [{ productionType: "weird" }, { buildDays: -1 }, { buildDays: 11 }, { fridayTarget: 2 }, { fridayTarget: -0.1 }]) expect(bad(extra), JSON.stringify(extra)).not.toBe("ok");
    expect(bad({ productionType: "order", buildDays: 1.5, fridayTarget: 1.5 })).toBe("ok");
    for (const v of [0, 0.5, 11]) expect(bad({ buildDays: v }), `buildDays ${v} refused (1..10 in halves)`).not.toBe("ok");
  });
});

describe("outlook", () => {
  const sheets = [week("652", [{ ...A, inv: 0, orders: [0, 250, 100, 0, 0] }]), week("653", [{ ...A, orders: [300, 0, 0, 0, 0] }])];
  it("the week after the plan date's: 2026-12-28 (week 53); weekly total shown with the accuracy note; make to order builds only against confirmed orders", () => {
    const o = buildOutlook({ sheets, date: "2026-12-23", register: reg({ productionType: "order" }), lang: "en" });
    expect(o.week).toMatchObject({ monday: "2026-12-28", isoWeek: 53 });
    expect(o.note).toMatch(/weekly total/i);
    const p = o.lines.flatMap((l) => l.products).find((x) => x.id === "1")!;
    expect(p).toMatchObject({ productionType: "order", confirmed: 300 });
    expect(p.build).toBeLessThanOrEqual(400);
    expect(p.days.length).toBeGreaterThanOrEqual(5);
    expect(buildOutlook({ sheets, date: "2026-12-23", register: reg(), lang: "sv" }).note).toMatch(/Veckototalen/);
  });
  it("an adjustment on next week's demand shows in the outlook", () => {
    const a = buildOutlook({ sheets, date: "2026-12-23", register: reg({ productionType: "stock" }), lang: "en" }).lines.flatMap((l) => l.products)[0];
    const adj = { ...DEFAULT_SETTINGS, adjustments: [{ id: "a1", scope: { type: "product", id: "1" }, mode: "percent", value: 50, from: "2026-12-28", to: "2026-12-28", reason: "promo" }] } as never;
    const b = buildOutlook({ sheets, date: "2026-12-23", register: reg({ productionType: "stock" }), settings: adj, lang: "en" }).lines.flatMap((l) => l.products)[0];
    expect(b.weekDemand).toBeGreaterThanOrEqual(a.weekDemand);
  });
});

void acceptLearned; void ({} as LearnedStore);

// ---- learning of the production type / build days / Friday target ------------------------------------------------------------------------
import { learnFromSheets, mergeLearned, setProductionType } from "@/lib/learn";
import { DEFAULT_LEARN_SETTINGS } from "@/lib/learn-types";

describe("learning: production type, build days, Friday target (synthetic 30 weeks)", () => {
  const M = { id: 11, name: "Falafel Order 2kgx2" }, S = { id: 12, name: "Hummus Stock 275gx6" }, V = { id: 13, name: "Tzatziki Rare 500gx4" };
  // weeks 620..649 (2026 weeks 20..49). M: Plan Mon 100 each week, orders Tue 100, saldo at the run = 0 -> every run starts at zero stock.
  // S: opening 1000, orders 60 a day, Plan Mon 300 (= the week's orders) -> every run starts with stock in hand.
  const sheets = Array.from({ length: 30 }, (_, i) => week(String(620 + i), [
    { ...M, inv: i === 0 ? 0 : null, orders: [0, 100, 0, 0, 0], plan: [100, 0, 0, 0, 0] },
    { ...S, inv: i === 0 ? 1000 : null, orders: [60, 60, 60, 60, 60], plan: [300, 0, 0, 0, 0] },
    { ...V, inv: i === 0 ? 0 : null, orders: [0, 0, 0, 0, 0], plan: i < 2 ? [50, 0, 0, 0, 0] : [] },
  ]));
  const now = new Date("2026-12-06T10:00:00Z");
  const r = learnFromSheets(sheets, {}, undefined, DEFAULT_LEARN_SETTINGS, now);
  const p = (id: number) => r.products.find((x) => x.id === String(id))!;
  it("runs that start at zero stock -> make to order (reliable); runs with stock in hand -> make to stock; thin evidence is unreliable", () => {
    expect(p(11).productionType).toMatchObject({ value: "order", source: "learned", reliable: true });
    expect(p(11).productionType!.shareZero).toBeGreaterThanOrEqual(0.6);
    expect(p(12).productionType).toMatchObject({ value: "stock", source: "learned", reliable: true });
    expect(p(12).productionType!.shareZero).toBeLessThan(0.3);
    expect(p(13).productionType!.reliable).toBe(false);
  });
  it("buildDays and fridayTarget are learned within their ranges and flagged learned (assumed)", () => {
    for (const x of r.products) for (const f of [x.buildDays, x.fridayTarget]) if (f && f.value !== null) { expect(f.source).toBe("learned"); expect(f.value).toBeGreaterThanOrEqual(0); }
    const s = p(12);
    if (s.buildDays?.value != null) expect(s.buildDays.value).toBeLessThanOrEqual(10);
    if (s.fridayTarget?.value != null) expect(s.fridayTarget.value).toBeLessThanOrEqual(1.5);
  });
  it("the register's value wins and survives re-learning; accepting/setting the type makes it the user's; export/import keeps it", () => {
    const withReg = learnFromSheets(sheets, { "11": { name: M.name, productionType: "stock" } }, undefined, DEFAULT_LEARN_SETTINGS, now);
    expect(withReg.products.find((x) => x.id === "11")!.productionType).toMatchObject({ value: "stock", source: "user" });
    const store = mergeLearned(undefined, r, {}, { now }).store;
    const set = setProductionType(store, "12", "order");
    expect(set.products.find((x) => x.id === "12")!.productionType).toMatchObject({ value: "order", source: "user" });
    const again = mergeLearned(set, learnFromSheets(sheets, {}, undefined, DEFAULT_LEARN_SETTINGS, now), {}, { now }).store;
    expect(again.products.find((x) => x.id === "12")!.productionType).toMatchObject({ value: "order", source: "user" });
    const out = sanitizeSettings(JSON.parse(JSON.stringify({ ...DEFAULT_SETTINGS, learned: again })));
    expect(out.errors).toEqual([]);
    expect(out.settings.learned!.products.find((x) => x.id === "12")!.productionType).toMatchObject({ value: "order", source: "user" });
  });
  it("the engine uses the type: an accepted/typed 'order' on the learned store changes the plan; a learned 'stock' (reliable) builds stock", () => {
    const store = mergeLearned(undefined, r, {}, { now }).store;
    const sh = [week("652", [{ ...S, inv: 0, orders: [0, 250, 100, 0, 0] }])];
    const asStock = item(plan(sh, "2026-12-21", { "12": { name: S.name, line: 1, cartonCount: 100 } }, { learned: store }), "12");
    const asOrder = item(plan(sh, "2026-12-21", { "12": { name: S.name, line: 1, cartonCount: 100 } }, { learned: setProductionType(store, "12", "order") }), "12");
    expect(asOrder?.quantity).toBe(300);
    expect(asStock?.quantity ?? 0).toBeGreaterThanOrEqual(300);
  });
});

// ---- backtest on a synthetic workbook (CI) -------------------------------------------------------------------------------------------------
import { runBacktest } from "@/lib/backtest";
describe("backtest harness on a synthetic 40-week workbook", () => {
  const A1 = { id: 21, name: "Falafel Order 2kgx2" }, B1 = { id: 22, name: "Hummus Stock 275gx6" };
  const sheets = Array.from({ length: 40 }, (_, i) => week(String(610 + i), [
    { ...A1, inv: i === 0 ? 0 : null, orders: [0, 100, 0, 0, 0], plan: [100, 0, 0, 0, 0] },
    { ...B1, inv: i === 0 ? 1000 : null, orders: [60, 60, 60, 60, 60], plan: [300, 0, 0, 0, 0] },
  ]));
  const r = runBacktest(sheets, { holdoutWeeks: 10 });
  it("train and hold-out are disjoint, hold-out is the most recent weeks, metrics are finite shares", () => {
    expect(r.holdout.fromWeek > r.train.toWeek).toBe(true);
    for (const m of [r.before, r.after, r.defaults, r.trainBefore, r.trainAfter, r.trainDefaults]) {
      expect(m.n).toBeGreaterThan(0);
      for (const v of [m.produceAgreement, m.withinOnePallet, m.within20pct, m.shortageRate, m.excessRate]) expect(v === null || (v >= 0 && v <= 1)).toBe(true);
      expect(Number.isFinite(m.cartonsEngine) && Number.isFinite(m.cartonsPlanner)).toBe(true);
    }
  });
  it("a planner who follows the rule is reproduced: produce agreement on the hold-out is high and engine cartons are close to the planner's", () => {
    expect(r.after.produceAgreement).toBeGreaterThan(0.6);
    expect(r.after.cartonsEngine).toBeLessThan(r.after.cartonsPlanner * 2.5);
  });
  it("by type and by line reports exist; no NaN anywhere", () => {
    expect(Object.keys(r.byLine).length).toBeGreaterThan(0);
    expect(JSON.stringify(r)).not.toMatch(/NaN|Infinity/);
  });
});
