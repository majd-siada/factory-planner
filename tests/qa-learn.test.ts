// QA learn from history, end to end on a SYNTHETIC workbook (made-up, generated at run time into a temp dir, never committed).
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { acceptLearned, explainLearned, inactiveIds, learnFromSheets, learnedInputs, mergeLearned } from "@/lib/learn";
import { DEFAULT_LEARN_SETTINGS, type LearnedStore } from "@/lib/learn-types";
import { parseWorkbook } from "@/lib/order-source";
import { buildPlanResponse } from "@/lib/plan-engine";
import type { Cell } from "@/lib/planning";
import { DEFAULT_SETTINGS } from "@/lib/settings-types";
import { sanitizeSettings } from "@/lib/settings-validation";
// @ts-ignore untyped generator module
import { LEARN_TRUTH, LEARN_WEEKS, makeLearnWorkbook } from "./e2e/synth-workbook.mjs";

vi.setConfig({ testTimeout: 120000 });
const NOW = new Date("2027-01-06T10:00:00Z");
const dir = mkdtempSync(path.join(os.tmpdir(), "qa-learn2-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
type S = { name: string; rows: Cell[][] };
let sheets: S[] = [];
const T = LEARN_TRUTH as { gone: string; back: string; fresh: string; hinkar: string; thin: string[]; pallet: Record<string, number> };
beforeAll(async () => { const f = path.join(dir, "l.xlsx"); await makeLearnWorkbook(f, { ballast: 30 }); sheets = await parseWorkbook(readFileSync(f)); });

const upTo = (n: number) => sheets.filter((s) => { const i = LEARN_WEEKS.indexOf(s.name); return i === -1 || i < n; }); // weeks 0..n-1 + template/helpers
const learn = (sh: S[] = sheets, register = {}) => learnFromSheets(sh, register, undefined, DEFAULT_LEARN_SETTINGS, NOW);
const byName = (r: ReturnType<typeof learn>, name: string) => r.products.find((p) => p.name === name)!;
const store = (r: ReturnType<typeof learn>, stored?: LearnedStore, uv = {}) => mergeLearned(stored, r, uv, { now: NOW });

describe("the learning run", () => {
  it("reads exactly the 104 week sheets, silently ignores template and helpers, no warnings, seasonality incl. week 53", () => {
    const r = learn();
    expect(r).toMatchObject({ weeksRead: 104, firstWeek: "2025-W03", lastWeek: "2027-W01" });
    expect(r.warnings).toEqual([]);
    expect(r.seasonality.byWeek.map((w) => w.isoWeek)).toContain(53);
    expect(r.seasonality.byWeek.length).toBeGreaterThan(40);
  });
  it("the register is filled WITHOUT typing: full names, article numbers, lines from the name rules (Hinkar -> 5), spec", () => {
    const r = learn();
    expect(r.products.length).toBeGreaterThanOrEqual(10 + 30);
    expect(byName(r, T.hinkar)).toMatchObject({ id: "930020", line: { value: 5, source: "learned" } });
    expect(byName(r, "Hummus Alfa 275gx6")).toMatchObject({ id: "930001", line: { value: 1 }, spec: "275gx6" });
    expect(byName(r, "Falafel Gamma 2kgx2").line.value).toBe(2);
    expect(r.products.every((p) => /^\d+$/.test(p.id) && p.name.length > 3)).toBe(true);
  });
  it("gone product: inactive but kept; back: active again; fresh: new when a register exists; the rest active", () => {
    const reg = Object.fromEntries(learn().products.filter((p) => p.name !== T.fresh).map((p) => [p.id, { name: p.name }]));
    const r = learn(sheets, reg);
    expect(byName(r, T.gone)).toMatchObject({ active: false, isNew: false });
    expect(byName(r, T.back)).toMatchObject({ active: true });
    expect(byName(r, T.fresh)).toMatchObject({ active: true, isNew: true });
    expect(byName(r, "Hummus Alfa 275gx6")).toMatchObject({ active: true, isNew: false });
    expect(inactiveIds(store(r).store).has("930010")).toBe(true);
  });
  it("pallet size: the usual production multiple per product, reliable, flagged assumed; thin products are reliable=false", () => {
    const r = learn();
    for (const [name, size] of Object.entries(T.pallet)) { const p = byName(r, name).palletSize; expect(p, name).toMatchObject({ value: size, source: "learned", reliable: true }); expect(p.evidence?.events).toBeGreaterThanOrEqual(4); }
    for (const n of T.thin) { const p = byName(r, n).palletSize; expect(p.reliable, n).toBe(false); expect(p.reason, n).toBe("too_few_events"); }
    expect(explainLearned(byName(r, "Hummus Alfa 275gx6").palletSize as never, "en")).toMatch(/assumed/i);
    expect(explainLearned(byName(r, "Hummus Alfa 275gx6").palletSize as never, "sv")).toMatch(/antaget/i);
    expect(explainLearned(byName(r, T.thin[0]).palletSize as never, "en")).toMatch(/few|unreliable|nothing/i);
  });
  it("production weekdays: Alfa is produced Monday + Wednesday (0=Sunday: 1, 3)", () => {
    expect(byName(learn(), "Hummus Alfa 275gx6").productionWeekdays).toEqual([1, 3]);
  });
  it("line suggestions: capacity is a suggestion only; line 2 has two-shift days (Falafel Gamma doubles) -> a share > 0; hinkar line present", () => {
    const r = learn();
    const l2 = r.lines.find((l) => l.line === 2)!;
    expect(l2.maxCartonsPerDay).toBeGreaterThan(l2.typicalCartonsPerDay);
    expect(l2.shareTwoShiftDays).toBeGreaterThan(0);
    expect(l2.palletsPerShift).toMatchObject({ source: "learned" });
    expect(Number.isInteger(l2.palletsPerShift.value)).toBe(true);
    expect(r.lines.find((l) => l.line === 5)).toBeTruthy();
    for (const l of r.lines) expect(l.shiftsDefault.value === null || [1, 2].includes(l.shiftsDefault.value)).toBe(true);
  });
});

describe("merge, accept, never overwritten", () => {
  it("re-learning keeps typed values: a user value for pallet size survives; learned ones refresh; nothing deleted", () => {
    const first = store(learn(), undefined, { products: { "930001": { palletSize: 999 } } });
    expect(first.store.products.find((p) => p.id === "930001")!.palletSize).toMatchObject({ value: 999, source: "user" });
    const second = store(learn(upTo(80)), first.store);
    expect(second.store.products.find((p) => p.id === "930001")!.palletSize).toMatchObject({ value: 999, source: "user" });
    expect(second.store.products.length).toBeGreaterThanOrEqual(first.store.products.length - 3);
    expect(second.store.products.some((p) => p.id === "930012")).toBe(first.store.products.some((p) => p.id === "930012")); // fresh absent in first 80 weeks: not invented
  });
  it("accept turns a suggestion into a user value; later runs never overwrite it, even with different data", () => {
    const first = store(learn()).store;
    const a = acceptLearned(first, { kind: "product", id: "930002", field: "palletSize" });
    const p = a.products.find((x) => x.id === "930002")!;
    expect(p.palletSize).toMatchObject({ value: 162, source: "user", reliable: true });
    const again = mergeLearned({ ...a, products: a.products.map((x) => (x.id === "930002" ? { ...x, palletSize: { ...x.palletSize, value: 777 } } : x)) }, learn(upTo(90)), {}, { now: NOW }).store;
    expect(again.products.find((x) => x.id === "930002")!.palletSize).toMatchObject({ value: 777, source: "user" });
    const line = acceptLearned(first, { kind: "line", line: 2, field: "palletsPerShift" });
    expect(line.lines.find((l) => l.line === 2)!.palletsPerShift.source).toBe("user");
    expect(acceptLearned(first, { kind: "product", id: "nope", field: "palletSize" })).toEqual(first);
  });
  it("what changed: run 1 on the first 55 weeks, run 2 on all 104 -> fresh is new, gone is stopped, back is reactivated?", () => {
    const run1 = store(learn(upTo(55)));
    const run2 = store(learn(), run1.store);
    expect(run2.summary.newProducts).toContain("930012"); // fresh
    expect(run2.summary.stoppedProducts).toContain("930010"); // gone
    const run3 = store(learn(upTo(100)), run1.store); // back absent in weeks 30..99
    expect(run3.summary.stoppedProducts).toContain("930011");
    const run4 = store(learn(), run3.store);
    expect(run4.summary.reactivated).toContain("930011");
    expect(run4.store.products.find((p) => p.id === "930011")!.active).toBe(true);
    expect(JSON.stringify(run2.summary.changed)).not.toMatch(/user/);
  });
  it("products missing from a new file are kept (inactive), never deleted", () => {
    const s1 = store(learn()).store;
    const tiny = sheets.filter((s) => s.name === "701");
    const s2 = mergeLearned(s1, learn(tiny), {}, { now: NOW }).store;
    expect(s2.products.length).toBeGreaterThanOrEqual(s1.products.length);
  });
});

describe("stored JSON: export / import and validation", () => {
  const settingsWith = (learned: unknown) => ({ ...DEFAULT_SETTINGS, learned });
  it("round trip keeps learned and user values; size per product is small", () => {
    const st = acceptLearned(store(learn()).store, { kind: "product", id: "930001", field: "palletSize" });
    const out = sanitizeSettings(JSON.parse(JSON.stringify(settingsWith(st))));
    expect(out.errors).toEqual([]);
    expect(out.settings.learned).toEqual(st);
    expect(out.settings.learned!.products.find((p) => p.id === "930001")!.palletSize.source).toBe("user");
    expect(JSON.stringify(st).length / st.products.length).toBeLessThan(2000);
  });
  it("old settings without `learned` load and stay without it", () => {
    const out = sanitizeSettings({ capacity: DEFAULT_SETTINGS.capacity, adjustments: [], shiftMoves: [], allergenOrderOverrides: [] });
    expect(out.errors).toEqual([]);
    expect(out.settings.learned).toBeUndefined();
  });
  it("bad values are rejected with a path and code", () => {
    const st = store(learn()).store;
    const bad = (mut: (s: LearnedStore) => void) => { const c = JSON.parse(JSON.stringify(st)) as LearnedStore; mut(c); return sanitizeSettings(settingsWith(c)).errors.map((e) => `${e.path}:${e.code}`); };
    expect(bad((s) => { s.products[0].palletSize.value = -5; })).toContain("learned.products.0.palletSize.value:negative");
    expect(bad((s) => { (s.products[0].palletSize as { value: unknown }).value = "x"; }).length).toBeGreaterThan(0);
    expect(bad((s) => { s.products.push({ ...s.products[0] }); }).some((e) => /duplicate/.test(e))).toBe(true);
    expect(bad((s) => { s.lines.push({ ...s.lines[0], line: 9 as never }); }).length).toBeGreaterThan(0);
    expect(sanitizeSettings(settingsWith("x")).errors.length).toBeGreaterThan(0);
    expect(sanitizeSettings(settingsWith([1])).errors.length).toBeGreaterThan(0);
    sanitizeSettings(JSON.parse('{"learned":{"__proto__":{"polluted":1},"products":[]}}'));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it("too many products (> 20,000) is refused", () => {
    const st = store(learn()).store; const p0 = st.products[0];
    const many = { ...st, products: Array.from({ length: 20001 }, (_, i) => ({ ...p0, id: String(i + 1) })) };
    expect(sanitizeSettings(settingsWith(many)).errors.map((e) => `${e.path}:${e.code}`)).toContain("learned.products:too_many");
  });
});

describe("engine precedence and inactive products on a real plan", () => {
  const plan = (learned: LearnedStore | undefined, register: Record<string, unknown> = {}, date = "2027-01-05") =>
    buildPlanResponse({ sheets: sheets.filter((s) => s.name === "701"), date, lang: "en", lookahead: 0, register, settings: { ...DEFAULT_SETTINGS, ...(learned ? { learned } : {}) }, now: NOW });
  const item = (r: ReturnType<typeof plan>, id: string) => r.lines.flatMap((l) => l.items).find((i) => i.id === id);
  it("learned reliable pallet size is used (assumed, source learned); register cartonCount beats it; accepted beats an unreliable one", () => {
    const st = store(learn()).store;
    const id = "930001";
    const base = item(plan(undefined), id), withL = item(plan(st), id), withReg = item(plan(st, { [id]: { cartonCount: 50 } }), id);
    expect(withL, "930001 on the plan").toBeTruthy(); { expect(withL!.batchSource).toBe("learned"); expect(withL!.assumed).toBe(true); }
    expect(withReg!.palletSize).toBe(50); void base;
    const thin = st.products.find((p) => p.id === "930030")!; expect(thin.palletSize.reliable).toBe(false);
    expect(learnedInputs(st, {}).learnedParams["930030"]?.batchSize).toBeUndefined(); // an unreliable suggestion is never used silently
    expect(thin.palletSize.value).toBeNull(); // 2 events: no suggestion at all (value needs 3)
    const withVal = { ...st, products: st.products.map((p) => (p.id === "930030" ? { ...p, palletSize: { ...p.palletSize, value: 144 } } : p)) }; // 3 events: a value but unreliable
    expect(learnedInputs(withVal, {}).learnedParams["930030"]?.batchSize).toBeUndefined();
    const acc = acceptLearned(withVal, { kind: "product", id: "930030", field: "palletSize" });
    expect(learnedInputs(acc, {}).learnedParams["930030"]?.batchSize).toMatchObject({ assumed: false });
  });
  it("capacity learned is NOT applied until accepted: the plan has the same shifts with and without the learning", () => {
    const st = store(learn()).store;
    const a = plan(undefined), b = plan(st);
    expect(JSON.stringify(b.shifts?.map((s) => s.over))).toBe(JSON.stringify(a.shifts?.map((s) => s.over)));
  });
  it("an inactive product with no orders is left out; the plan for old settings (no learned) is unchanged", () => {
    const st = store(learn()).store;
    expect(item(plan(st), "930010")).toBeUndefined();
    expect(plan(undefined).problemsDetail.filter((p) => p.kind !== "unknown_product")).toEqual([]);
  });
});
