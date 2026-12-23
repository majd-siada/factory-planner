// Stock building: make to stock / make to order requirement, explanation, plan = inventory, precedence.
import { describe, expect, it } from "vitest";
import { computeInventory } from "@/lib/inventory-model";
import type { Learned, LearnedStore } from "@/lib/learn-types";
import { buildPlanResponse } from "@/lib/plan-engine";
import { explainPlanItem, type Cell } from "@/lib/planning";
import { validateCell } from "@/lib/register-validation";
import { DEFAULT_SETTINGS } from "@/lib/settings-types";
import { buildSettingsFrom, explainBuild, requirementFor, resolveBuild } from "@/lib/stock-build";
import type { DemandDay } from "@/lib/inventory";

// Days from Monday 2026-12-21 (index 0 = the plan date).
const dem = (start: string, list: (number | [number, "history"])[]): DemandDay[] =>
  Array.from({ length: 22 }, (_, i) => {
    const v = list[i] ?? 0;
    const [orders, src] = Array.isArray(v) ? v : [v, "confirmed" as const];
    const d = new Date(Date.parse(`${start}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
    return { date: d, orders, source: src };
  });
const base = { date: "2026-12-21", saldo: 0, buildDays: 3, fridayTarget: 0.9, safety: 0, reserve: 0, batchSize: 1, capacity: null };

describe("make to order", () => {
  const order = { ...base, type: "order" as const };
  it("confirmed orders of the next order-day not covered by stock, rounded UP to the pallet; no safety, no reserve", () => {
    const r = requirementFor({ ...order, saldo: 150, safety: 999, reserve: 999, batchSize: 100, demand: dem("2026-12-21", [80, 420, 700]) });
    expect(r).toMatchObject({ type: "order", target: 420, needed: 270, rounded: 300, production: 300, safety: 0, reserve: 0 });
    expect(r.orderDays).toEqual([{ date: "2026-12-22", quantity: 420, source: "confirmed" }]);
  });
  it("0 when stock covers the order or when there is no confirmed order (estimates never count)", () => {
    expect(requirementFor({ ...order, saldo: 500, demand: dem("2026-12-21", [0, 420]) }).production).toBe(0);
    expect(requirementFor({ ...order, saldo: 0, demand: dem("2026-12-21", [0, [900, "history"], [900, "history"]]) }).production).toBe(0);
    expect(requirementFor({ ...order, saldo: 0, demand: dem("2026-12-21", []) }).production).toBe(0);
  });
  it("skips days without orders (weekend): the next ORDER-day counts", () => {
    const r = requirementFor({ ...order, date: "2026-12-25", saldo: 0, demand: dem("2026-12-25", [0, 0, 0, 350]) }); // Fri; orders Monday 28
    expect(r.orderDays[0]).toMatchObject({ date: "2026-12-28", quantity: 350 });
  });
  it("sv and en sentences", () => {
    const r = requirementFor({ ...order, saldo: 150, batchSize: 100, demand: dem("2026-12-21", [80, 420]) });
    expect(explainBuild(r, "en", 100)).toBe("Make to order: confirmed order 420 (2026-12-22); stock after today's orders 150; need 270 -> rounded up to 300 (whole pallets of 100).");
    expect(explainBuild(r, "sv", 100)).toContain("Tillverkas mot order: bekräftad order 420");
    expect(explainBuild(requirementFor({ ...order, demand: dem("2026-12-21", []) }), "en")).toContain("nothing to produce");
  });
});

describe("make to stock", () => {
  const stock = { ...base, type: "stock" as const };
  it("target = next buildDays order-days + safety + reserve; production = target - saldo rounded up to whole pallets", () => {
    const r = requirementFor({ ...stock, saldo: 300, safety: 50, reserve: 100, batchSize: 100, demand: dem("2026-12-21", [100, 500, 400, 520, 600]) });
    expect(r.orderDays.map((d) => d.quantity)).toEqual([500, 400, 520]);
    expect(r).toMatchObject({ confirmed: 1420, estimated: 0, target: 1420 + 50 + 100, needed: 1270, rounded: 1300, production: 1300, pallets: 13 });
  });
  it("a day without expected demand is not an order-day; the window counts order-days, not calendar days", () => {
    const r = requirementFor({ ...stock, buildDays: 2, demand: dem("2026-12-24", [0, 0, 0, 0, 300, 0, 0, 200, 900]) }); // Thu 24th; orders Mon 28th and Thu 31st
    expect(r.orderDays.map((d) => d.date)).toEqual(["2026-12-28", "2026-12-31"]);
  });
  it("a non-whole number of build days takes a share of the last order-day", () => {
    expect(requirementFor({ ...stock, buildDays: 2.5, demand: dem("2026-12-21", [0, 400, 400, 400]) }).target).toBe(400 + 400 + 200);
  });
  it("estimated days are marked and the sentence says how much is estimated for next week: next 3 order-days 1,420 incl. 600 estimated for next week", () => {
    // Thursday: Fri 820 confirmed, then next week Mon/Tue estimated 300 + 300
    const r = requirementFor({ ...stock, date: "2026-12-24", saldo: 0, demand: dem("2026-12-24", [0, 820, 0, 0, [300, "history"], [300, "history"]]) });
    expect(r).toMatchObject({ confirmed: 820, estimated: 600, nextWeekPart: 600 });
    expect(explainBuild(r, "en")).toContain("next 3 order-days 1,420 incl. 600 estimated for next week");
    expect(explainBuild(r, "sv")).toContain("kommande 3 orderdagar 1 420 varav 600 uppskattat för nästa vecka");
  });
  it("Friday: holds fridayTarget x next week's expected orders (never less than the usual window)", () => {
    const week = [[400, "history"], [500, "history"], [600, "history"], [500, "history"], [500, "history"]] as [number, "history"][]; // Mon..Fri next week = 2500
    const r = requirementFor({ ...stock, date: "2026-12-25", saldo: 100, triggerDays: 3, demand: dem("2026-12-25", [0, 0, 0, ...week]) });
    expect(r.fridayTarget).toBe(0.9);
    expect(r.target).toBe(Math.ceil(400 * 0.9) + 450 + 540 + 450 + 450); // 0.9 x each of next week's days (ceil per day)
    expect(r.needed).toBe(r.target - 100);
    expect(explainBuild(r, "en")).toContain("Friday: 90% of next week's expected orders");
    // a small Friday target never lowers the usual 3-order-day window
    const small = requirementFor({ ...stock, date: "2026-12-25", fridayTarget: 0.1, triggerDays: 3, demand: dem("2026-12-25", [0, 0, 0, ...week]) });
    expect(small.target).toBe(400 + 500 + 600);
  });
  it("capacity caps in whole pallets and flags it", () => {
    const r = requirementFor({ ...stock, batchSize: 100, capacity: 500, demand: dem("2026-12-21", [0, 900, 900, 900]) });
    expect(r).toMatchObject({ rounded: 2700, production: 500, capped: true });
  });
  it("stock above the target needs nothing", () => {
    expect(requirementFor({ ...stock, saldo: 9999, demand: dem("2026-12-21", [0, 100, 100, 100]) }).production).toBe(0);
  });
});

// A real week sheet: orders Mon 100, Tue 200, Wed 300 (confirmed), 50 on hand.
const H: Cell[] = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1", "Ordersum.", "Plan TIS", "K2", "Ordersum.", "Plan ONS", "K3"];
const sheets = [{ name: "652", rows: [H, [1, "Hummus A 275gx6", 50, 0, 0, 100, 0, 0, 200, 0, 0, 300]] as Cell[][] }];
const plan = (productionType?: "stock" | "order", extra: Record<string, unknown> = {}, learned?: LearnedStore) =>
  buildPlanResponse({ sheets, date: "2026-12-21", lang: "en", lookahead: 0, register: { "1": { name: "Hummus A 275gx6", line: 1, cartonCount: 100, ...(productionType ? { productionType } : {}), ...extra } }, settings: { ...DEFAULT_SETTINGS, ...(learned ? { learned } : {}) } });
const itemOf = (r: ReturnType<typeof plan>) => r.lines.flatMap((l) => l.items).find((i) => i.id === "1");

describe("in the plan", () => {
  it("without a production type the coverage rule is unchanged (default)", () => {
    expect(itemOf(plan())!.build).toBeUndefined();
  });
  it("make to stock: buildDays 2 -> Tue 200 + Wed 300, saldo 50 - 100 = -50, need 550 -> 600; explained with the build part", () => {
    const i = itemOf(plan("stock", { buildDays: 2 }))!;
    expect(i.quantity).toBe(600);
    expect(i.build).toMatchObject({ type: "stock", confirmed: 500, saldo: -50, needed: 550, rounded: 600, buildDays: 2 });
    expect(i.explanation).toContain("Build stock: next 2 order-days 500");
    expect(explainPlanItem(i, 0, "sv")).toContain("Bygger lager: kommande 2 orderdagar 500");
  });
  it("make to order: only Tue's confirmed 200 not covered by the saldo -50 -> 250 -> 300", () => {
    const i = itemOf(plan("order"))!;
    expect(i.quantity).toBe(300);
    expect(i.build).toMatchObject({ type: "order", safety: 0, reserve: 0, needed: 250 });
  });
  it("make to order with no order the next order-day: nothing is suggested", () => {
    const none = buildPlanResponse({ sheets: [{ name: "652", rows: [H, [1, "Hummus A 275gx6", 50, 0, 0, 100, 0, 0, 0, 0, 0, 0]] as Cell[][] }], date: "2026-12-21", lang: "en", lookahead: 0, register: { "1": { name: "Hummus A 275gx6", line: 1, cartonCount: 100, productionType: "order" } } });
    expect(none.lines.flatMap((l) => l.items).find((i) => i.id === "1")).toBeUndefined();
  });
  it("plan = inventory: the same quantity and build in the inventory view", () => {
    const i = itemOf(plan("stock", { buildDays: 2 }))!;
    const inv = computeInventory({ sheets, date: "2026-12-21", movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 1, cartonCounts: { "1": 100 }, buildSettings: buildSettingsFrom({ "1": { productionType: "stock", buildDays: 2 } }, null) }).items[0];
    expect(inv.recommended).toBe(i.quantity);
    expect(inv.build?.needed).toBe(i.build!.needed);
  });
  it("the reserve is part of the target for make to stock and ignored for make to order", () => {
    const stock = itemOf(plan("stock", { buildDays: 2, reserve: 100 }))!;
    expect(stock.build).toMatchObject({ reserve: 100, needed: 650, rounded: 700 });
    expect(itemOf(plan("order", { reserve: 100 }))!.build).toMatchObject({ reserve: 0, needed: 250 });
  });
  it("final plan override still wins (suggestion kept)", () => {
    const r = buildPlanResponse({ sheets, date: "2026-12-21", lang: "en", lookahead: 0, register: { "1": { name: "A", line: 1, cartonCount: 100, productionType: "stock", buildDays: 2 } }, settings: { ...DEFAULT_SETTINGS, finalQuantities: [{ date: "2026-12-21", productId: "1", quantity: 1000 }] } });
    expect(itemOf(r)).toMatchObject({ quantity: 1000, suggested: 600, overridden: true });
  });
});

describe("precedence: user > accepted > learned (reliable) > default", () => {
  const L = <T,>(value: T, over: Partial<Learned<T>> = {}): Learned<T> => ({ value, source: "learned", reliable: true, ...over });
  const store = (p: Record<string, unknown>): LearnedStore => ({ version: 1, learnedAt: "2026-12-22T09:00:00.000Z", settings: { inactiveAfterWeeks: 26, minEventsReliable: 4 }, lines: [], seasonality: { byWeek: [] }, weeksRead: 1, firstWeek: "", lastWeek: "", products: [{ id: "1", name: "A", line: L(1 as const), firstSeenWeek: "", lastSeenWeek: "", active: true, isNew: false, palletSize: L(null), reserve: L(null), safety: L(null), maxLevel: L(null), productionWeekdays: [], weeksWithProduction: 0, ...p }] as unknown as LearnedStore["products"] });
  const type = (v: "stock" | "order", over: Partial<Learned<"stock" | "order">> = {}) => ({ ...L(v, over), runs: 10, runsAtZeroStock: 1, shareZero: 0.1, basis: "share" as const });
  it("a reliable learned type and build days are used (assumed); an unreliable one is not", () => {
    const used = buildSettingsFrom({}, store({ productionType: type("stock"), buildDays: L(2) }));
    expect(used["1"]).toMatchObject({ type: "stock", typeAssumed: true, buildDays: 2, buildDaysAssumed: true });
    expect(resolveBuild(used["1"])).toMatchObject({ buildDays: 2, fridayTarget: 0.9, assumed: true }); // Friday target = default
    expect(buildSettingsFrom({}, store({ productionType: type("stock", { reliable: false }) }))["1"]).toBeUndefined();
  });
  it("the register's value (the user's) wins over the learned one; an accepted one counts as the user's", () => {
    expect(buildSettingsFrom({ "1": { productionType: "order" } }, store({ productionType: type("stock") }))["1"]).toMatchObject({ type: "order", typeAssumed: false });
    expect(buildSettingsFrom({}, store({ productionType: type("stock", { source: "user" }) }))["1"]).toMatchObject({ type: "stock", typeAssumed: false });
    expect(buildSettingsFrom({ "1": { productionType: "stock", buildDays: 4 } }, store({ productionType: type("order"), buildDays: L(2) }))["1"]).toMatchObject({ buildDays: 4, buildDaysAssumed: false });
  });
  it("the plan uses the learned type", () => {
    const i = itemOf(plan(undefined, {}, store({ productionType: type("order") })))!;
    expect(i.build).toMatchObject({ type: "order" });
  });
});

describe("KPI plan match uses the same rule as the plan", () => {
  it("a make-to-order product is judged by the order rule: Monday's Plan 300 for Wednesday's confirmed order 300 matches; without a type (coverage rule) it does not", async () => {
    const { computeKpis } = await import("@/lib/kpi");
    const rows: Cell[][] = [H, [1, "Hummus A 275gx6", 0, 0, 300, 0, 0, 0, 0, 0, 0, 300]];
    const kpi = (reg: import("@/lib/products").Register) => computeKpis([{ name: "652", rows }], reg, DEFAULT_SETTINGS, { fromDate: "2026-12-21", toDate: "2026-12-21" }, "en").planMatchPct.overall;
    expect(kpi({ "1": { line: 1, cartonCount: 100, productionType: "order" } })).toBe(100);
    expect(kpi({ "1": { line: 1, cartonCount: 100 } })).toBe(0);
  });
});

describe("the produce trigger: the stock after today's orders must NOT cover the next order-day(s)", () => {
  const stock = { ...base, type: "stock" as const, batchSize: 100 };
  const demand = dem("2026-12-21", [100, 500, 400, 520, 600]);
  it("not triggered when the saldo covers the next order-day: nothing is produced, however low the build target is above it", () => {
    const r = requirementFor({ ...stock, saldo: 600, demand });
    expect(r).toMatchObject({ triggered: false, triggerDays: 1, triggerDemand: 500, needed: 0, production: 0 });
    expect(explainBuild(r, "en", 100)).toContain("covers the next 1 day(s) (500): nothing to produce");
    expect(explainBuild(r, "sv", 100)).toContain("täcker de kommande 1 dagarna (500): ingen produktion");
  });
  it("triggered below it: HOW MUCH comes from the build target (next buildDays order-days + safety + reserve)", () => {
    const r = requirementFor({ ...stock, saldo: 400, demand });
    expect(r).toMatchObject({ triggered: true, target: 1420, needed: 1020, production: 1100 });
  });
  it("triggerDays 2 needs the stock to cover two order-days (fractions allowed); safety and reserve raise the bar", () => {
    expect(requirementFor({ ...stock, saldo: 600, triggerDays: 2, demand }).triggered).toBe(true); // 500 + 400 = 900 > 600
    expect(requirementFor({ ...stock, saldo: 600, triggerDays: 1.5, demand }).triggerDemand).toBe(700); // 500 + half of 400
    expect(requirementFor({ ...stock, saldo: 600, safety: 60, reserve: 50, demand }).triggered).toBe(true); // 500 + 60 + 50 > 600
    expect(requirementFor({ ...stock, saldo: 600, safety: 40, reserve: 50, demand }).triggered).toBe(false);
  });
  it("make to order has no trigger fields; the plan item carries the trigger in its build", () => {
    expect(requirementFor({ ...base, type: "order", saldo: 0, demand }).triggered).toBeUndefined();
    const i = itemOf(plan("stock", { buildDays: 2, triggerDays: 1.5 }))!;
    expect(i.build).toMatchObject({ triggerDays: 1.5, triggered: true });
  });
  it("register triggerDays is validated (0.5 to 5 in halves) and wins over the learned one", () => {
    for (const [v, ok] of [[0.5, true], [1, true], [2.5, true], [5, true], [0, false], [0.3, false], [6, false]] as const) expect(validateCell("triggerDays", v).ok, String(v)).toBe(ok);
    expect(buildSettingsFrom({ "1": { productionType: "stock", triggerDays: 2 } }, null)["1"]).toMatchObject({ triggerDays: 2, triggerDaysAssumed: false });
  });
});

describe("safety valve: a build never exceeds maxProductionWeeks of the expected demand", () => {
  const stock = { ...base, type: "stock" as const, batchSize: 100 };
  it("cuts a runaway target (3 weeks of demand + safety + reserve + what is owed by default) and says limited", () => {
    const demand = dem("2026-12-21", [0, 500, 500, 500, 500, 500, 0, 0, 500]);
    const r = requirementFor({ ...stock, buildDays: 10, saldo: 0, maxProductionWeeks: 0.5, demand });
    expect(r).toMatchObject({ limited: true, rounded: 3000 }); // 6 order-days of 500
    expect(r.production).toBe(1300); // 0.5 x 2,500 per week = 1,250 -> whole pallets 1,300
    const free = requirementFor({ ...stock, buildDays: 3, saldo: 0, demand });
    expect(free.limited).toBeUndefined(); // the default 3 weeks never bites a normal build
    expect(free.production).toBe(1500);
  });
  it("what is owed (a negative saldo), safety and reserve are outside the valve", () => {
    const demand = dem("2026-12-21", [0, 100, 100, 100, 100, 100]);
    const r = requirementFor({ ...stock, buildDays: 2, saldo: -4000, safety: 50, reserve: 100, maxProductionWeeks: 1, demand });
    expect(r.limited).toBeUndefined();
    expect(r.production).toBe(4400); // 2 order-days 200 + safety 50 + reserve 100 + the 4,000 owed, whole pallets; the valve (1 week 500 + 150 + 4,000) does not bite
  });
});

describe("the trigger counts calendar days (the planner's own rule)", () => {
  it("a next day without orders counts as a day: the stock only has to cover THAT day's demand, so a weekend does not pull the trigger forward", () => {
    const stock = { ...base, type: "stock" as const, batchSize: 100 };
    // Friday: tomorrow (Saturday) has no orders, Monday 500: calendar trigger covers 0 -> not triggered at saldo 100; one more day (2) would see Sunday 0 too; 3 days see Monday
    const demand = dem("2026-12-25", [0, 0, 0, 500, 500, 500]);
    expect(requirementFor({ ...stock, date: "2026-12-25", saldo: 100, demand }).triggered).toBe(false);
    expect(requirementFor({ ...stock, date: "2026-12-25", saldo: 100, triggerDays: 3, demand }).triggered).toBe(true);
    expect(requirementFor({ ...stock, date: "2026-12-25", saldo: -1, demand }).triggered).toBe(true); // a shortage always triggers
  });
});

describe("suggestions stay suggestions: the plan item says which settings are assumed", () => {
  it("assumedFields lists learned / calibrated / default settings; the user's own are not in it", () => {
    const user = itemOf(plan("stock", { buildDays: 2, fridayTarget: 0.9, triggerDays: 1 }))!;
    expect(user.build!.assumedFields).toEqual([]);
    const partly = itemOf(plan("stock", { buildDays: 2 }))!;
    expect(partly.build!.assumedFields).toEqual(["fridayTarget", "triggerDays"]);
    const L = (value: number) => ({ value, source: "learned" as const, reliable: true });
    const settings = buildSettingsFrom({ "1": { productionType: "stock" } }, { version: 1, learnedAt: "x", settings: { inactiveAfterWeeks: 26, minEventsReliable: 4 }, lines: [], seasonality: { byWeek: [] }, weeksRead: 1, firstWeek: "", lastWeek: "", products: [{ id: "1", name: "A", line: L(1), firstSeenWeek: "", lastSeenWeek: "", active: true, isNew: false, palletSize: { value: null, source: "learned", reliable: false }, reserve: { value: null, source: "learned", reliable: false }, safety: { value: null, source: "learned", reliable: false }, maxLevel: { value: null, source: "learned", reliable: false }, productionWeekdays: [], weeksWithProduction: 0, buildDays: L(3) }] as unknown as LearnedStore["products"] });
    expect(resolveBuild(settings["1"]).assumedFields).toEqual(["buildDays", "fridayTarget", "triggerDays"]); // the register's type is the user's; learned build days are assumed
  });
});
