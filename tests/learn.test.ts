import { describe, expect, it } from "vitest";
import { parseWeekSheet, type Cell } from "@/lib/planning";
import { sanitizeSettings } from "@/lib/settings-validation";
import { acceptLearned, explainLearned, learnFromSheets, mergeLearned, mondayOfSheetName, weekSheetsOf } from "@/lib/learn";
import { DEFAULT_LEARN_SETTINGS, type LearnedStore } from "@/lib/learn-types";
import type { Register } from "@/lib/products";
import { NOW, PRODUCTS, WEEKS, sheetsFor } from "./helpers/learn-workbook";

const sheets = sheetsFor(PRODUCTS);
const learn = (register: Register = {}) => learnFromSheets(sheets, register, undefined, DEFAULT_LEARN_SETTINGS, NOW);
const prod = (r: ReturnType<typeof learn>, id: number) => r.products.find((p) => p.id === String(id))!;

describe("which sheets are read", () => {
  it("only real week sheets, the latest 104 of the 105 in the file, oldest first; template and helper sheets are ignored silently", () => {
    const weeks = weekSheetsOf(sheets, NOW);
    expect(WEEKS).toBe(105);
    expect(weeks).toHaveLength(104);
    expect(weeks[0].monday).toBe("2025-01-13");
    expect(weeks.at(-1)!.monday).toBe("2027-01-04");
    expect(weeks.map((w) => w.sheet.name)).not.toContain("Mall");
    const r = learn();
    expect(r.warnings).toEqual([]);
    expect(r).toMatchObject({ weeksRead: 104, firstWeek: "2025-W03", lastWeek: "2027-W01" });
  });
  it("a smaller limit keeps the latest weeks", () => {
    expect(weekSheetsOf(sheets, NOW, 10)).toHaveLength(10);
    expect(weekSheetsOf(sheets, NOW, 10)[9].monday).toBe("2027-01-04");
  });
  it("sheet names map to Mondays: 653 = 2026 week 53, 701 = 2027 week 1, 4-digit 2601 = 2026 week 1, a year without week 53 gives nothing", () => {
    expect(mondayOfSheetName("653", NOW)).toBe("2026-12-28");
    expect(mondayOfSheetName("701", NOW)).toBe("2027-01-04");
    expect(mondayOfSheetName("517", NOW)).toBe("2025-04-21");
    expect(mondayOfSheetName("2601", NOW)).toBe("2025-12-29");
    expect(mondayOfSheetName("553", NOW)).toBeNull(); // 2025 has 52 weeks
  });
  it("seasonality has every week number seen, week 53 included, as information", () => {
    const weeks = learn().seasonality.byWeek.map((w) => w.isoWeek);
    expect(weeks).toContain(53);
    expect(weeks).toContain(1);
    expect(learn().seasonality.byWeek.find((w) => w.isoWeek === 10)!.avgCartons).toBeGreaterThan(0);
  });
});

describe("what is learned per product", () => {
  const r = learn();
  it("the register fills itself: full name (digits allowed), suggested line (hinkar 5, Vitlök Pressad 2, Toum 1), spec and kg per carton", () => {
    expect(prod(r, 1)).toMatchObject({ name: "Hummus Alfa 275gx6", spec: "275gx6", kgPerCarton: 1.65 });
    expect(prod(r, 1).line).toMatchObject({ value: 1, source: "learned" });
    expect(prod(r, 2).line.value).toBe(2);
    expect(prod(r, 3).line.value).toBe(5);
    expect(prod(r, 4).line.value).toBe(2);
    expect(prod(r, 5).line.value).toBe(1);
  });
  it("pallet size from the production pattern with evidence; thin evidence is flagged unreliable, never silently trusted", () => {
    expect(prod(r, 1).palletSize).toMatchObject({ value: 144, source: "learned", reliable: true, evidence: { events: 208, min: 1440, max: 3024 } });
    expect(prod(r, 9).palletSize).toMatchObject({ value: null, reliable: false, reason: "too_few_events" });
  });
  it("first / last seen week, production weekdays and weeks with production", () => {
    expect(prod(r, 1)).toMatchObject({ firstSeenWeek: "2025-W03", lastSeenWeek: "2027-W01", productionWeekdays: [1, 3], weeksWithProduction: 104 });
    expect(prod(r, 6)).toMatchObject({ firstSeenWeek: "2025-W03", lastSeenWeek: "2025-W41" });
  });
  it("active / inactive: a product with no orders for 26 weeks is inactive (kept in the list), a reappearing one is active, a one with a gap shorter than the limit stays active", () => {
    expect(prod(r, 6).active).toBe(false);
    expect(prod(r, 7).active).toBe(true);
    expect(prod(r, 1).active).toBe(true);
    const wide = learnFromSheets(sheets, {}, undefined, { ...DEFAULT_LEARN_SETTINGS, inactiveAfterWeeks: 100 }, NOW);
    expect(wide.products.find((p) => p.id === "6")!.active).toBe(true); // 65 weeks since the last order < 100
  });
  it("new = not in the register (only when a register exists); values the register holds are the user's", () => {
    expect(learn().products.some((p) => p.isNew)).toBe(false); // empty register: nothing is 'new'
    const withReg = learn({ "1": { name: "Hummus Alfa 275gx6", line: 1, cartonCount: 288, reserve: 50 } });
    expect(prod(withReg, 8).isNew).toBe(true);
    expect(prod(withReg, 1).isNew).toBe(false);
    expect(prod(withReg, 1).palletSize).toMatchObject({ value: 288, source: "user" }); // the register wins over the 144 learned
    expect(prod(withReg, 1).reserve).toMatchObject({ value: 50, source: "user" });
    expect(withReg.summary.newProducts).toContain("8");
  });
});

describe("what is learned per line", () => {
  const line1 = () => learn().lines.find((l) => l.line === 1)!;
  it("typical / max per day, two-shift days, palletsPerShift and shiftsDefault suggestions (flagged learned, never applied)", () => {
    expect(line1()).toMatchObject({ shareTwoShiftDays: 0.5, maxPalletsPerShift: 12 });
    expect(line1().typicalPalletsPerShift).toBeGreaterThan(10);
    expect(line1().palletsPerShift).toMatchObject({ value: 12, source: "learned", reliable: true });
    expect(line1().shiftsDefault).toMatchObject({ value: 2, source: "learned", reliable: true });
    expect(line1().perShift).toBeDefined();
  });
  it("information on the group by weekday; a line with no production is absent", () => {
    expect(line1().groupByWeekday.every((g) => g.share > 0 && g.share <= 1)).toBe(true);
    expect(learn().lines.map((l) => l.line)).not.toContain(3);
  });
});

describe("merge, accept, export/import", () => {
  const first = () => mergeLearned(null, learn(), {}, { now: NOW });
  it("the first run stores everything with no 'new' flood in the summary", () => {
    const { store, summary } = first();
    expect(store).toMatchObject({ version: 1, weeksRead: 104, learnedAt: NOW.toISOString() });
    expect(summary).toEqual({ newProducts: [], stoppedProducts: [], reactivated: [], changed: [] });
  });
  it("accept turns a suggestion into a user value; a later learning run never overwrites it, but refreshes learned ones", () => {
    let { store } = first();
    store = acceptLearned(store, { kind: "product", id: "1", field: "palletSize" });
    expect(store.products.find((p) => p.id === "1")!.palletSize).toMatchObject({ value: 144, source: "user", reliable: true });
    // a new file in which product 1 is produced in other multiples and product 2 changed
    const changed = sheetsFor(PRODUCTS.map((p) => (p.id === 1 ? { ...p, at: (w: number, wd: number) => ({ orders: 100, plan: wd === 1 ? 700 : wd === 3 ? 1400 : 0 }) } : p.id === 2 ? { ...p, at: (_w: number, wd: number) => ({ orders: 100, plan: wd === 2 ? 480 : 0 }) } : p)));
    const merged = mergeLearned(store, learnFromSheets(changed, {}, undefined, DEFAULT_LEARN_SETTINGS, NOW), {}, { now: NOW });
    expect(merged.store.products.find((p) => p.id === "1")!.palletSize).toMatchObject({ value: 144, source: "user" }); // untouched
    expect(merged.store.products.find((p) => p.id === "2")!.palletSize).toMatchObject({ value: 480, source: "learned" }); // refreshed
    expect(merged.summary.changed).toContainEqual({ id: "2", field: "palletSize", from: 600, to: 480 });
    expect(merged.summary.changed.some((c) => c.id === "1" && c.field === "palletSize")).toBe(false);
  });
  it("user values typed since count as user and win; stopped / reactivated / new / not-in-file products are reported and never deleted", () => {
    const { store } = first();
    const stopped = sheetsFor(PRODUCTS.map((p) => (p.id === 1 ? { ...p, at: (w: number) => ({ orders: w < 60 ? 100 : 0 }) } : p)));
    const next = mergeLearned(store, learnFromSheets(stopped, {}, undefined, DEFAULT_LEARN_SETTINGS, NOW), { products: { "2": { palletSize: 90 } } }, { now: NOW });
    expect(next.summary.stoppedProducts).toContain("1");
    expect(next.store.products.find((p) => p.id === "1")!.active).toBe(false);
    expect(next.store.products.find((p) => p.id === "2")!.palletSize).toMatchObject({ value: 90, source: "user" });
    // a file without product 9: it stays in the store (inactive), nothing is deleted
    const without = sheetsFor(PRODUCTS.filter((p) => p.id !== 9));
    const m2 = mergeLearned(next.store, learnFromSheets(without, {}, undefined, DEFAULT_LEARN_SETTINGS, NOW), {}, { now: NOW });
    expect(m2.store.products.map((p) => p.id)).toContain("9");
    // reactivation: the stopped product 1 orders again
    const m3 = mergeLearned(m2.store, learn(), {}, { now: NOW });
    expect(m2.summary.reactivated).toContain("1"); // product 1 orders again in this file
    expect(m2.store.products.find((p) => p.id === "1")!.active).toBe(true);
    expect(m3.summary.stoppedProducts).toEqual([]);
  });
  it("accepting a line suggestion; accepting nothing (no value) changes nothing; the store survives a JSON round trip", () => {
    const { store } = first();
    const accepted = acceptLearned(store, { kind: "line", line: 1, field: "palletsPerShift" });
    expect(accepted.lines.find((l) => l.line === 1)!.palletsPerShift).toMatchObject({ value: 12, source: "user" });
    const none = acceptLearned(store, { kind: "product", id: "9", field: "palletSize" });
    expect(none.products.find((p) => p.id === "9")!.palletSize.source).toBe("learned");
    expect(JSON.parse(JSON.stringify(accepted)) as LearnedStore).toEqual(accepted);
  });
});

describe("explanations", () => {
  it("sv and en say where a value comes from and flag the unreliable ones", () => {
    const r = learn();
    expect(explainLearned(prod(r, 1).palletSize, "en")).toContain("Learned from the history (104 weeks; 208 observations; min 1440, median 2232, max 3024), assumed: confirm.");
    expect(explainLearned(prod(r, 1).palletSize, "sv")).toContain("Inlärt från historiken");
    expect(explainLearned(prod(r, 9).palletSize, "en")).toBe("Too few observations for a suggestion.");
    expect(explainLearned({ value: 5, source: "user", reliable: true }, "sv")).toBe("Satt av dig.");
  });
});

describe("settings: learned is stored, validated and bounded", () => {
  it("round trips through sanitizeSettings (export/import) with user and learned values; old settings without it load; errors have paths", async () => {
    const { store } = mergeLearned(null, learn(), {}, { now: NOW });
    const accepted = acceptLearned(store, { kind: "product", id: "1", field: "palletSize" });
    const back = sanitizeSettings(JSON.parse(JSON.stringify({ learned: accepted })));
    expect(back.errors).toEqual([]);
    expect(back.settings.learned).toEqual(accepted);
    expect(sanitizeSettings({}).settings.learned).toBeUndefined();
    const bad = (mut: (s: Record<string, unknown>) => void) => {
      const copy = JSON.parse(JSON.stringify(accepted)) as Record<string, unknown>;
      mut(copy);
      return sanitizeSettings({ learned: copy }).errors.map((e) => `${e.path}:${e.code}`);
    };
    expect(bad((s) => ((s.products as { palletSize: { value: unknown } }[])[0].palletSize.value = -5))).toEqual(["learned.products.0.palletSize.value:negative"]);
    expect(bad((s) => ((s.products as { line: { value: unknown } }[])[0].line.value = 9))).toEqual(["learned.products.0.line.value:invalid"]);
    expect(bad((s) => ((s.products as { palletSize: { source: unknown } }[])[0].palletSize.source = "admin"))).toEqual(["learned.products.0.palletSize.source:invalid"]);
    expect(bad((s) => (s.products = Array.from({ length: 20_001 }, () => ({}))))).toEqual(["learned.products:too_many"]);
    expect(bad((s) => ((s.products as { id: string }[])[1].id = (s.products as { id: string }[])[0].id))).toEqual(["learned.products.1:duplicate"]);
    expect(bad((s) => (s.lines = [1, 2, 3, 4, 5, 5].map((line) => ({ line }))))).toEqual(["learned.lines:too_many"]);
    expect(sanitizeSettings({ learned: "x" }).errors).toEqual([{ path: "learned", code: "invalid" }]);
  });
});

describe("performance", () => {
  it("104 week sheets x 300 products x 97 columns learn in a few seconds, with progress after every sheet", () => {
    let s = 11;
    const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    const many = Array.from({ length: 300 }, (_, i) => ({ id: 100 + i, name: `Hummus P${i} 275gx6`, at: () => ({ orders: rnd() < 0.5 ? Math.round(rnd() * 200) : 0, plan: rnd() < 0.3 ? 144 * (1 + Math.floor(rnd() * 5)) : 0 }) }));
    const big = sheetsFor(many, { weeks: 104, helpers: false });
    const progress: number[] = [];
    const t = Date.now();
    const r = learnFromSheets(big, {}, undefined, DEFAULT_LEARN_SETTINGS, NOW, (done) => progress.push(done));
    const ms = Date.now() - t;
    expect(r.products).toHaveLength(300);
    expect(progress).toHaveLength(104);
    expect(progress.at(-1)).toBe(104);
    expect(ms).toBeLessThan(20_000);
  });
});

describe("typed values and register rows", () => {
  it("setUserValue makes a typed value the user's (a later learning run keeps it); learnedRegisterRows fills the register without typing", async () => {
    const { setUserValue, learnedRegisterRows } = await import("@/lib/learn");
    const { store } = mergeLearned(null, learn(), {}, { now: NOW });
    const typed = setUserValue(store, { kind: "product", id: "1", field: "reserve" }, 500);
    expect(typed.products.find((p) => p.id === "1")!.reserve).toMatchObject({ value: 500, source: "user", reliable: true });
    const again = mergeLearned(typed, learn(), {}, { now: NOW }).store;
    expect(again.products.find((p) => p.id === "1")!.reserve).toMatchObject({ value: 500, source: "user" });
    expect(setUserValue(store, { kind: "line", line: 1, field: "palletsPerShift" }, 14).lines.find((l) => l.line === 1)!.palletsPerShift).toMatchObject({ value: 14, source: "user" });
    const rows = learnedRegisterRows(store);
    expect(rows).toHaveLength(9);
    expect(rows.find((r) => r.id === "1")).toEqual({ id: "1", name: "Hummus Alfa 275gx6", line: 1, spec: "275gx6", kgPerCarton: 1.65 });
    expect(learnedRegisterRows(store, { activeOnly: true }).map((r) => r.id)).not.toContain("6");
  });
});

describe("real-file shape: text label first, numeric article number second; exact cartons, no pallet pattern", () => {
  const HEAD = ["Artikelnr", "Artikelnr", "Artikel", "Ordersum.", "Inv. Jeeves", "Plan MÅN", "K1"];
  const sheet = (name: string, rows: Cell[][]) => ({ name, rows: [[], [], HEAD, ...rows] });
  it("the column with the numbers is the article number (digits only), the label does not fragment the ids", () => {
    const a = sheet("652", [["Hummus Alfa v1 275gx6", 910001, "Hummus Alfa 275gx6", 0, 5, 0, 7]]);
    const b = sheet("701", [["Hummus Alfa v2 275gx6", 910001, "Hummus Alfa 275gx6", 0, null, 0, 9]]); // the label changed
    const r = learnFromSheets([a, b], {}, undefined, DEFAULT_LEARN_SETTINGS, NOW);
    expect(r.products.map((p) => p.id)).toEqual(["910001"]);
    expect(r.products[0].name).toBe("Hummus Alfa 275gx6");
    expect(sanitizeSettings({ learned: mergeLearned(null, r, {}, { now: NOW }).store }).errors).toEqual([]);
  });
  it("a tie keeps the first column; the plan uses the same id column", () => {
    expect(parseWeekSheet("652", [[], [], HEAD, ["1", "2", "X", 0, 5, 0, 7]]).products[0].id).toBe("1");
    expect(parseWeekSheet("652", [[], [], HEAD, ["Label", 910001, "X", 0, 5, 0, 7], ["Label2", 910002, "Y", 0, 5, 0, 7]]).products.map((p) => p.id)).toEqual(["910001", "910002"]);
  });
  it("exact-carton production (no multiples): no pallet size is suggested, with reason no_pattern; a chance gcd (2, 6, 18, 162) is not a pattern", async () => {
    const { plausiblePallet } = await import("@/lib/learn");
    expect(plausiblePallet(2, [4, 6, 8, 10, 12])).toBe(false);
    expect(plausiblePallet(18, [18, 54, 90, 36, 72, 108])).toBe(false); // all different: no repeat
    expect(plausiblePallet(162, [162, 324, 486, 648])).toBe(false);
    expect(plausiblePallet(144, [144, 144, 288, 144, 288, 432])).toBe(true);
    let seed = 3;
    const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    const exact = sheetsFor([{ id: 1, name: "Hummus Exakt 275gx6", at: (w, wd) => ({ orders: 100, plan: wd === 1 ? 200 + Math.floor(rnd() * 900) : 0 }) }], { weeks: 60, helpers: false });
    const r = learnFromSheets(exact, {}, undefined, DEFAULT_LEARN_SETTINGS, NOW);
    expect(r.products[0].palletSize).toMatchObject({ value: null, reliable: false, reason: "no_pattern" });
    expect(explainLearned(r.products[0].palletSize, "sv")).toContain("inget pallmönster");
  });
  it("capacity is given in pallets only when the line's pallet sizes are trusted; otherwise null (cartons stay)", () => {
    const exact = sheetsFor([{ id: 1, name: "Hummus Exakt 275gx6", at: (w, wd) => ({ orders: 100, plan: wd === 1 || wd === 3 ? 500 + ((w * 37 + wd * 11) % 400) : 0 }) }], { weeks: 60, helpers: false });
    const line1 = learnFromSheets(exact, {}, undefined, DEFAULT_LEARN_SETTINGS, NOW).lines.find((l) => l.line === 1)!;
    expect(line1.palletsPerShift).toMatchObject({ value: null, reliable: false });
    expect(line1.typicalPalletsPerShift).toBeUndefined();
    expect(line1.typicalCartonsPerDay).toBeGreaterThan(0);
  });
});

describe("learning how the planner builds stock", () => {
  // S: steady stock builder (orders 100 a day, makes 250 on Wednesday and Friday, a week's start stock of 500 never runs out)
  // O: make to order (opening 0; makes Monday what Tuesday's order of 300 needs)
  // M: two runs only
  const S = { id: 1, name: "Hummus Lager 275gx6", at: (_w: number, wd: number) => ({ orders: 100, plan: wd === 3 || wd === 5 ? 250 : 0 }) };
  const O = { id: 2, name: "Hummus Order 275gx6", opening: 0, at: (_w: number, wd: number) => ({ orders: wd === 2 ? 300 : 0, plan: wd === 1 ? 300 : 0 }) };
  const M = { id: 3, name: "Hummus Sällan 150gx6", at: (w: number, wd: number) => ({ orders: 50, plan: (w === 5 || w === 50) && wd === 2 ? 100 : 0 }) };
  const r = learnFromSheets(sheetsFor([S, O, M], { weeks: 104, helpers: false }), {}, undefined, DEFAULT_LEARN_SETTINGS, NOW);
  const get = (id: number) => r.products.find((p) => p.id === String(id))!;
  it("production type: runs that start at zero stock (saldo <= 0) decide: < 30 % = stock, >= 60 % = order; flagged assumed (learned) with the evidence", () => {
    expect(get(1).productionType).toMatchObject({ value: "stock", source: "learned", reliable: true, basis: "cover", runs: 208, runsAtZeroStock: 0, shareZero: 0 });
    expect(get(2).productionType).toMatchObject({ value: "order", source: "learned", reliable: true, runs: 104, runsAtZeroStock: 104, shareZero: 1 });
  });
  it("too few runs: a value may be suggested but is flagged unreliable (too_few_events), never trusted by the plan", () => {
    expect(get(3).productionType).toMatchObject({ runs: 2, reliable: false, reason: "too_few_events" });
  });
  it("build days = median order-days covered by the stock after production; Friday target = median Friday end stock / next week's orders", () => {
    expect(get(1).buildDays!.value).toBeGreaterThanOrEqual(4.5); // 4.5 order-days after Wednesday, 5 after Friday
    expect(get(1).buildDays!.value).toBeLessThanOrEqual(5);
    expect(get(1).buildDays).toMatchObject({ source: "learned", reliable: true });
    expect(get(1).fridayTarget).toMatchObject({ source: "learned", reliable: true });
    expect(get(1).fridayTarget!.value).toBeGreaterThan(0.95);
    expect(get(1).fridayTarget!.value).toBeLessThanOrEqual(1);
    expect(get(2).fridayTarget!.value).toBeNull(); // no Friday production
  });
  it("the register's values are the user's and win", () => {
    const reg = learnFromSheets(sheetsFor([S], { weeks: 104, helpers: false }), { "1": { productionType: "order", buildDays: 3, fridayTarget: 0.5 } }, undefined, DEFAULT_LEARN_SETTINGS, NOW).products[0];
    expect(reg.productionType).toMatchObject({ value: "order", source: "user" });
    expect(reg.buildDays).toMatchObject({ value: 3, source: "user" });
    expect(reg.fridayTarget).toMatchObject({ value: 0.5, source: "user" });
  });
  it("merge keeps an accepted type / build days; a typed production type wins; export/import round trip", async () => {
    const { setProductionType } = await import("@/lib/learn");
    let { store } = mergeLearned(null, r, {}, { now: NOW });
    store = setProductionType(store, "1", "order");
    store = acceptLearned(store, { kind: "product", id: "1", field: "buildDays" });
    const again = mergeLearned(store, r, {}, { now: NOW }).store.products.find((p) => p.id === "1")!;
    expect(again.productionType).toMatchObject({ value: "order", source: "user" });
    expect(again.buildDays).toMatchObject({ value: get(1).buildDays!.value, source: "user" });
    const back = sanitizeSettings(JSON.parse(JSON.stringify({ learned: store })));
    expect(back.errors).toEqual([]);
    expect(back.settings.learned!.products.find((p) => p.id === "1")!.productionType).toMatchObject({ value: "order", source: "user" });
    expect(back.settings.learned!.products.find((p) => p.id === "2")!.fridayTarget).toMatchObject({ value: null });
  });
  it("an invalid production type in stored settings is refused with a path", () => {
    const { store } = mergeLearned(null, r, {}, { now: NOW });
    const copy = JSON.parse(JSON.stringify(store)) as { products: { productionType: { value: unknown } }[] };
    copy.products[0].productionType.value = "maybe";
    expect(sanitizeSettings({ learned: copy }).errors).toEqual([{ path: "learned.products.0.productionType.value", code: "invalid" }]);
  });
});

describe("learning the produce trigger", () => {
  it("triggerDays = the smallest number of order-days that 80 % of the runs started below (1 to 5, in halves); the register's value is the user's", () => {
    const S = { id: 1, name: "Hummus Lager 275gx6", at: (_w: number, wd: number) => ({ orders: 100, plan: wd === 3 || wd === 5 ? 250 : 0 }) };
    const r = learnFromSheets(sheetsFor([S], { weeks: 104, helpers: false }), {}, undefined, DEFAULT_LEARN_SETTINGS, NOW).products[0];
    expect(r.triggerDays).toMatchObject({ source: "learned", reliable: true });
    expect(r.triggerDays!.value).toBeGreaterThanOrEqual(1);
    expect(r.triggerDays!.value).toBeLessThanOrEqual(5);
    expect((r.triggerDays!.value! * 2) % 1).toBe(0);
    const reg = learnFromSheets(sheetsFor([S], { weeks: 104, helpers: false }), { "1": { triggerDays: 2 } }, undefined, DEFAULT_LEARN_SETTINGS, NOW).products[0];
    expect(reg.triggerDays).toMatchObject({ value: 2, source: "user" });
  });
});

describe("production type: a just-in-time stock product is not make to order", () => {
  // J: runs when the stock has fallen to zero (every run starts at zero) but then makes 3 days of demand (a buffer): STOCK. O: makes exactly the next order: ORDER.
  const J = { id: 1, name: "Hummus Just 275gx6", opening: 0, at: (w: number, wd: number) => ({ orders: wd >= 1 && wd <= 5 ? 100 : 0, plan: wd === 1 || wd === 4 ? 300 + (wd === 1 ? 0 : 0) : 0 }) };
  const O2 = { id: 2, name: "Hummus Order 275gx6", opening: 0, at: (_w: number, wd: number) => ({ orders: wd === 2 ? 300 : 0, plan: wd === 1 ? 300 : 0 }) };
  const F = { id: 3, name: "Hummus Few 275gx6", at: (w: number, wd: number) => ({ orders: 50, plan: w < 3 && wd === 2 ? 100 : 0 }) };
  const r = learnFromSheets(sheetsFor([J, O2, F], { weeks: 104, helpers: false }), {}, undefined, DEFAULT_LEARN_SETTINGS, NOW);
  const get = (id: number) => r.products.find((p) => p.id === String(id))!;
  it("stock after the run covering >= 1.5 order-days = stock (basis cover), even when every run starts at zero; exactly the next order = order", () => {
    expect(get(1).productionType).toMatchObject({ value: "stock", basis: "cover", reliable: true });
    expect(get(1).productionType!.coverAfter).toBeGreaterThanOrEqual(1.5);
    expect(get(2).productionType).toMatchObject({ value: "order", reliable: true });
  });
  it("3 runs or fewer: no type at all (null, too_few_events); reliable needs 8 runs", () => {
    expect(get(3).productionType).toMatchObject({ value: null, reliable: false, reason: "too_few_events", runs: 3 });
  });
});
