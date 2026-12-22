// Plan wiring: shifts, capacity warnings, fill suggestions, allergen order, adjustments from settings, trial request.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { planWithRegister, localiseShifts } from "@/lib/plan-extras";
import { resolveInfo, type Register } from "@/lib/products";
import type { Cell } from "@/lib/planning";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings-types";
import { planFromUpload, SettingsInvalidError } from "@/lib/trial";

const HEADER = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1", "Ordersum.", "Plan TIS", "K2"];
// Tuesday 2026-12-22 orders (K2); everything has a pallet of 10 via the register
const P = (id: number, name: string, inv: number, tue: number): Cell[] => [id, name, inv, 0, 0, 0, 0, 0, tue];
const sheets = [{ name: "652", rows: [HEADER, P(1, "Hummus A 150gx6", 0, 80), P(2, "Hummus B 150gx6", 0, 60), P(3, "Hummus C 150gx6", 0, 50), P(4, "Hummus D 150gx6", 100, 10), P(5, "Hinkar 2,5 kg", 0, 30)] as Cell[][] }];
const register: Register = Object.fromEntries([1, 2, 3, 4].map((id) => [String(id), { name: `H${id}`, line: 1, group: "Small", cartonCount: 10, allergen: id === 2 ? "Sesam" : id === 3 ? "" : "Sesam" }]));
register["5"] = { name: "Hinkar", line: 5, cartonCount: 10, allergen: "Sesam" };
const infoFor = (p: { id: string; name: string }) => ({ ...resolveInfo(register, p.id, p.name), line: register[p.id]?.line });
const inventory = { cartonCounts: { "1": 10, "2": 10, "3": 10, "4": 10, "5": 10 } };
const settingsWith = (line1: object, extra: Partial<AppSettings> = {}): AppSettings => ({ ...DEFAULT_SETTINGS, ...extra, capacity: { lines: { ...DEFAULT_SETTINGS.capacity.lines, 1: { shifts: 2, palletsPerShift: null, shiftOverrides: {}, ...line1 } } } });
const run = (settings: AppSettings) => planWithRegister(sheets, "2026-12-22", infoFor, 0, "suggestion", register, {}, inventory, settings);
const ids = (xs: { id: string }[]) => xs.map((i) => i.id);
const line = (r: ReturnType<typeof run>, l: number) => r.shifts!.find((s) => s.line === l)!;

describe("plan shifts", () => {
  it("every line has an entry; with the default settings no capacity is entered, so nothing is split and it says so", () => {
    const r = run(DEFAULT_SETTINGS);
    expect(r.shifts!.map((s) => s.line)).toEqual([1, 2, 3, 4, 5]);
    expect(line(r, 1)).toMatchObject({ palletsPerShift: null, warning: "capacity_not_entered", over: false, evening: [], spare: 0 });
    expect(ids(line(r, 1).day).sort()).toEqual(["1", "2", "3"]);
    expect(line(r, 1).explanation).toContain("enter capacity");
  });
  it("two shifts with a capacity: day = most urgent up to capacity, rest in the evening; quantities are the same items", () => {
    const r = run(settingsWith({ palletsPerShift: 10 }));
    const l1 = line(r, 1);
    expect(l1.count).toBe(2);
    // A 8 pallets, B 6, C 5 (no shortage differences: all short the same day, larger requirement first): day = A (8), evening = B + C (11 > 10: over)
    expect(ids(l1.day)).toEqual(["1"]);
    expect(ids(l1.evening).sort()).toEqual(["2", "3"]);
    expect(l1.usedPallets).toEqual({ day: 8, evening: 11 });
    expect(l1).toMatchObject({ over: true, overBy: 1, warning: "over_capacity", spare: 0, capacityPallets: 20 });
    expect(l1.explanation).toBe("Day 8 of 10 pallets; evening 11 of 10; over capacity by 1 pallets.");
    expect(r.lines[0].items.map((i) => i.quantity).reduce((a, b) => a + b, 0)).toBe(190); // nothing dropped
  });
  it("spare capacity gives SUGGESTIONS only (not added to the plan)", () => {
    const r = run(settingsWith({ palletsPerShift: 20 }));
    const l1 = line(r, 1);
    expect(l1.spare).toBe(21); // 40 - 19
    expect(ids(l1.fillSuggestions)).toEqual(["4"]); // product 4 is not on the plan (stock covers it), same group
    expect(l1.fillSuggestions[0].quantity).toBe(10);
    expect(ids(r.lines[0].items)).not.toContain("4");
    expect(l1.fillSuggestions[0].explanation).toContain("Suggestion");
  });
  it("a manual move wins; one shift keeps everything in day", () => {
    const moved = run(settingsWith({ palletsPerShift: 10 }, { shiftMoves: [{ date: "2026-12-22", productId: "1", shift: "evening" }] }));
    expect(ids(line(moved, 1).evening)).toContain("1");
    expect(ids(line(run(settingsWith({ palletsPerShift: 10, shifts: 1 })), 1).day).sort()).toEqual(["1", "2", "3"]);
    expect(line(run(settingsWith({ palletsPerShift: 10, shifts: 1 })), 1).evening).toEqual([]);
    expect(line(run(settingsWith({ palletsPerShift: 10, shiftOverrides: { "2026-12-22": 1 } })), 1).count).toBe(1); // per-date override
  });
  it("Hinkar (line 5) has its own capacity row (not entered here), is outside groups and needsManualAdd", () => {
    const r = run(settingsWith({ palletsPerShift: 1 }));
    expect(line(r, 5)).toMatchObject({ count: 1, palletsPerShift: null, over: false, warning: "capacity_not_entered", evening: [], fillSuggestions: [] });
    expect(ids(line(r, 5).day)).toEqual(["5"]);
    expect(r.needsManualAdd).toEqual([]);
  });
  it("allergen order: same allergen set together, planner override wins", () => {
    const r = run(settingsWith({ palletsPerShift: 100, shifts: 1 }));
    expect(line(r, 1).allergenOrder.changes.day).toBe(1); // Sesam (1, 2) and none (3)
    expect(line(r, 1).allergenOrder.explanation).toContain("1 allergen change");
    const forced = run(settingsWith({ palletsPerShift: 100, shifts: 1 }, { allergenOrderOverrides: [{ date: "2026-12-22", line: 1, shift: "day", order: ["3", "2", "1"] }] }));
    expect(line(forced, 1).allergenOrder.day).toEqual(["3", "2", "1"]);
    expect(ids(line(forced, 1).day)).toEqual(["3", "2", "1"]);
  });
  it("localiseShifts gives the sentences in Swedish", () => {
    const sv = localiseShifts(run(settingsWith({ palletsPerShift: 10 })).shifts!, "sv")[0];
    expect(sv.explanation).toContain("Dag 8 av 10 pallar");
    expect(sv.allergenOrder.explanation).toContain("allergenbyt");
  });
});

describe("adjustments from the settings reach the plan", () => {
  it("a +50% product adjustment raises the requirement and is reported", () => {
    const base = run(DEFAULT_SETTINGS).lines[0].items.find((i) => i.id === "1")!;
    const adj = run({ ...DEFAULT_SETTINGS, adjustments: [{ id: "a", scope: { type: "product", id: "1" }, mode: "percent", value: 50, from: "2026-12-22", to: "2026-12-22", reason: "promo" }] });
    const item = adj.lines[0].items.find((i) => i.id === "1")!;
    expect(item.netRequirement).toBe(Math.ceil(base.netRequirement! * 1.5));
    expect(item.explanation).toContain("+50% promo");
    expect(adj.adjustmentsApplied).toEqual([{ adjustmentId: "a", productId: "1", label: "+50% promo" }]);
  });
});

describe("trial request carries the settings", () => {
  const file = () => new File([new Uint8Array(readFileSync("data/sample-orders.xlsx"))], "orders.xlsx");
  it("validates them (422-style error) and uses them", async () => {
    const bad = await planFromUpload(file(), "2026-12-22", null, new Date("2026-12-21T09:00:00Z"), null, null, {}, JSON.stringify({ capacity: { lines: { 1: { shifts: 4 } } } })).catch((e) => e);
    expect(bad).toBeInstanceOf(SettingsInvalidError);
    expect(bad.errors).toEqual([{ path: "capacity.lines.1.shifts", code: "invalid" }]);
    const ok = await planFromUpload(file(), "2026-12-22", null, new Date("2026-12-21T09:00:00Z"), null, null, {}, JSON.stringify({ capacity: { lines: { 1: { shifts: 2, palletsPerShift: 5 } } } }));
    const l1 = ok.result!.shifts!.find((s) => s.line === 1)!;
    expect(l1).toMatchObject({ count: 2, palletsPerShift: 5 });
    expect(await planFromUpload(file(), "2026-12-22", null, new Date("2026-12-21T09:00:00Z"), null, null, {}, "{oops").catch((e) => e)).toBeInstanceOf(SettingsInvalidError);
  });
});

describe("explicitly adding a fill suggestion (shiftMoves for a product that is not on the plan)", () => {
  it("puts one whole pallet of it on the plan and in that shift; plain suggestions stay out", () => {
    const base = run(settingsWith({ palletsPerShift: 20 }));
    expect(ids(base.lines[0].items)).not.toContain("4");
    const added = run(settingsWith({ palletsPerShift: 20 }, { shiftMoves: [{ date: "2026-12-22", productId: "4", shift: "evening" }] }));
    const item = added.lines[0].items.find((i) => i.id === "4")!;
    expect(item).toMatchObject({ quantity: 10, addedFromSuggestion: true });
    expect(ids(line(added, 1).evening)).toContain("4");
    expect(ids(line(added, 1).fillSuggestions)).not.toContain("4");
    expect(added.totalCartons).toBe(base.totalCartons + 10);
    // another date or an unknown product adds nothing
    expect(ids(run(settingsWith({ palletsPerShift: 20 }, { shiftMoves: [{ date: "2026-12-23", productId: "4", shift: "evening" }] })).lines[0].items)).not.toContain("4");
    expect(run(settingsWith({ palletsPerShift: 20 }, { shiftMoves: [{ date: "2026-12-22", productId: "999", shift: "day" }] })).totalCartons).toBe(base.totalCartons);
  });
  it("lists the products whose pallet size is only assumed", () => {
    const noSize = planWithRegister(sheets, "2026-12-22", infoFor, 0, "suggestion", register, {}, { cartonCounts: { "1": 10 } }, settingsWith({ palletsPerShift: 20 }));
    expect(line(noSize, 1).assumedPallets.sort()).toEqual(["2", "3"]);
    expect(line(run(settingsWith({ palletsPerShift: 20 })), 1).assumedPallets).toEqual([]);
  });
});

describe("Hinkar (line 5) own capacity and shifts", () => {
  const withHinkar = (cap: object, extra: Partial<AppSettings> = {}): AppSettings => ({ ...DEFAULT_SETTINGS, ...extra, capacity: { lines: { ...DEFAULT_SETTINGS.capacity.lines, 5: { shifts: 1, palletsPerShift: null, shiftOverrides: {}, ...cap } } } });
  it("computes used / capacity / over / spare for line 5 from its own settings", () => {
    const ok = line(run(withHinkar({ palletsPerShift: 5 })), 5);
    expect(ok).toMatchObject({ count: 1, palletsPerShift: 5, capacityPallets: 5, over: false, spare: 2, usedPallets: { day: 3, evening: 0 } }); // 30 cartons = 3 pallets
    expect(ok.explanation).toBe("Day 3 of 5 pallets; evening 0 of 0; spare 2.");
  });
  it("over capacity is flagged and the quantity is NEVER dropped; the item stays in the plan", () => {
    const r = run(withHinkar({ palletsPerShift: 2 }));
    expect(line(r, 5)).toMatchObject({ over: true, overBy: 1, warning: "over_capacity" });
    expect(ids(r.lines[4].items)).toEqual(["5"]);
    expect(r.lines[4].items[0].quantity).toBe(30);
  });
  it("two shifts split Hinkar by its own capacity, independently of the hummus line", () => {
    const r = run({ ...withHinkar({ shifts: 2, palletsPerShift: 2 }), shiftMoves: [] });
    expect(line(r, 5).count).toBe(2);
    expect(line(r, 1).usedPallets).toEqual(run(DEFAULT_SETTINGS).shifts!.find((s) => s.line === 1)!.usedPallets); // line 1 unchanged
  });
  it("still never in needsManualAdd, still at the bottom, no fill suggestions", () => {
    const r = run(withHinkar({ palletsPerShift: 50 }));
    expect(r.needsManualAdd).toEqual([]);
    expect(r.lines.map((l) => l.line)).toEqual([1, 2, 3, 4, 5]);
    expect(line(r, 5).fillSuggestions).toEqual([]);
  });
});

describe("usedCartons per shift", () => {
  it("is the sum of the item quantities in each shift", () => {
    const r = run(settingsWith({ palletsPerShift: 10 }));
    const l1 = line(r, 1);
    expect(l1.usedCartons).toEqual({ day: l1.day.reduce((s, i) => s + i.quantity, 0), evening: l1.evening.reduce((s, i) => s + i.quantity, 0) });
    expect(l1.usedCartons.day + l1.usedCartons.evening).toBe(190);
  });
});
