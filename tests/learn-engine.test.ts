// How the plan uses what was learned: precedence, assumed flags, inactive products. (Synthetic data.)
import { describe, expect, it } from "vitest";
import { acceptLearned, learnedInputs, mergeLearned } from "@/lib/learn";
import type { Learned, LearnedProduct, LearnedStore } from "@/lib/learn-types";
import { buildPlanResponse } from "@/lib/plan-engine";
import { DEFAULT_SETTINGS } from "@/lib/settings-types";
import { PRODUCTS, sheetsFor, type SynthProduct } from "./helpers/learn-workbook";

const L = (value: number | null, over: Partial<Learned<number>> = {}): Learned<number> => ({ value, source: "learned", reliable: true, ...over });
const product = (id: string, over: Partial<LearnedProduct> = {}): LearnedProduct => ({
  id, name: `P${id}`, line: { value: 1, source: "learned", reliable: true }, firstSeenWeek: "2025-W03", lastSeenWeek: "2027-W01", active: true, isNew: false,
  palletSize: L(null), reserve: L(null), safety: L(null), maxLevel: L(null), productionWeekdays: [], weeksWithProduction: 0, ...over,
});
const store = (...products: LearnedProduct[]): LearnedStore => ({ version: 1, learnedAt: "2026-12-22T09:00:00.000Z", settings: { inactiveAfterWeeks: 26, minEventsReliable: 4 }, products, lines: [], seasonality: { byWeek: [] }, weeksRead: 104, firstWeek: "2025-W03", lastWeek: "2027-W01" });

// One week sheet "502" (2025 week 2, Monday 2025-01-06), stock 500, orders 800 a day: Tuesday needs production.
const week: SynthProduct[] = [
  { id: 1, name: "Hummus Alfa 275gx6", at: () => ({ orders: 800 }) },
  { id: 2, name: "Hummus Beta 275gx6", at: () => ({ orders: 800 }) },
  { id: 5, name: "Hinkar 2,5 kg", at: () => ({}) },
];
const sheets = sheetsFor(week, { weeks: 1, helpers: false });
const plan = (learned: LearnedStore | undefined, register: Record<string, unknown> = {}) => buildPlanResponse({ sheets, date: "2025-01-07", lang: "en", lookahead: 0, register, settings: { ...DEFAULT_SETTINGS, ...(learned ? { learned } : {}) } });
const item = (r: ReturnType<typeof plan>, id: string) => r.lines.flatMap((l) => l.items).find((i) => i.id === id);

describe("precedence: explicit setting > register > accepted > learned > data-derived default", () => {
  it("without learning the pallet size is the data-derived default, flagged assumed", () => {
    expect(item(plan(undefined), "1")).toMatchObject({ batchSource: "default", assumed: true });
  });
  it("a reliable learned pallet size is used and flagged assumed ('learned')", () => {
    const r = plan(store(product("1", { palletSize: L(144) })));
    expect(item(r, "1")).toMatchObject({ palletSize: 144, batchSource: "learned", assumed: true });
    expect(item(r, "1")!.quantity % 144).toBe(0);
  });
  it("an unreliable learned value is NOT used (never silently trusted)", () => {
    expect(item(plan(store(product("1", { palletSize: L(144, { reliable: false, reason: "too_few_events" }) }))), "1")).toMatchObject({ batchSource: "default" });
  });
  it("an accepted value is the user's: not assumed; the register's cartons per pallet wins over it", () => {
    const accepted = acceptLearned(store(product("1", { palletSize: L(144) })), { kind: "product", id: "1", field: "palletSize" });
    expect(item(plan(accepted), "1")).toMatchObject({ palletSize: 144, assumed: false });
    expect(item(plan(accepted, { "1": { name: "Hummus Alfa 275gx6", cartonCount: 100 } }), "1")).toMatchObject({ palletSize: 100, batchSource: "register", assumed: false });
  });
  it("learnedInputs: only usable values, accepted line only where the register has none", () => {
    const s = store(product("1", { palletSize: L(144), safety: L(30, { reliable: false }), maxLevel: L(900, { source: "user" }), line: { value: 2, source: "user", reliable: true } }));
    const { learnedParams, lineOf } = learnedInputs(s, {});
    expect(learnedParams["1"]).toEqual({ batchSize: { value: 144, assumed: true }, maxLevel: { value: 900, assumed: false } });
    expect(lineOf("1")).toBe(2);
    expect(learnedInputs(s, { "1": { line: 1 } }).lineOf("1")).toBeUndefined();
  });
  it("an accepted line is used by the plan (the hummus-named product moves to line 2)", () => {
    const r = plan(store(product("1", { line: { value: 2, source: "user", reliable: true } })));
    expect(r.lines.find((l) => l.line === 2)!.items.map((i) => i.id)).toContain("1");
  });
});

describe("inactive products", () => {
  it("are left out of the plan when they have no orders; a product with orders now stays (a stale flag must not hide a real need); Hinkar too", () => {
    const base = plan(undefined);
    expect(base.lines.find((l) => l.line === 5)!.items.map((i) => i.id)).toContain("5"); // Hinkar is always listed
    const r = plan(store(product("1", { active: false }), product("5", { active: false, line: { value: 5, source: "learned", reliable: true } })));
    expect(item(r, "1")).toBeDefined(); // has orders today
    expect(r.lines.find((l) => l.line === 5)!.items.map((i) => i.id)).not.toContain("5"); // no orders, inactive
  });
});

describe("learning end to end with the plan", () => {
  it("learn -> store -> plan uses the learned pallet size of the synthetic workbook", async () => {
    const { learnFromSheets } = await import("@/lib/learn");
    const { NOW } = await import("./helpers/learn-workbook");
    const { DEFAULT_LEARN_SETTINGS } = await import("@/lib/learn-types");
    const r = learnFromSheets(sheetsFor(PRODUCTS), {}, undefined, DEFAULT_LEARN_SETTINGS, NOW);
    const { store: learned } = mergeLearned(null, r, {}, { now: NOW });
    const out = plan(learned);
    expect(item(out, "1")).toMatchObject({ palletSize: 144, batchSource: "learned" });
  });
});
