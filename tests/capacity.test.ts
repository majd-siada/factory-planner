import { describe, expect, it } from "vitest";
import { capacityExplanation, fillSuggestions, palletsOf, shiftsFor, splitShifts } from "@/lib/capacity";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings-types";
import type { PlanItem } from "@/lib/planning";

// pallets of 10 cartons so that quantity / 10 = pallets
const it_ = (id: string, pallets: number, shortage: string | null, over: Partial<PlanItem> = {}): PlanItem => ({
  id, product: `P${id}`, cartons: pallets * 10, stock: 0, orders: pallets * 10, ordersAhead: 0, plannerPlan: 0, quantity: pallets * 10,
  info: { line: 1, group: "Small" }, palletSize: 10, netRequirement: pallets * 10, rounded: pallets * 10, shortageDate: shortage, ...over,
});
const ids = (xs: PlanItem[]) => xs.map((i) => i.id);

describe("shiftsFor", () => {
  const s: AppSettings = { ...DEFAULT_SETTINGS, capacity: { lines: { ...DEFAULT_SETTINGS.capacity.lines, 1: { shifts: 1, palletsPerShift: 20, shiftOverrides: { "2026-12-24": 2 } } } } };
  it("defaults: line 1 one shift, line 2 two shifts, lines 3 and 4 one shift, line 5 one (not capacity limited)", () => {
    expect([1, 2, 3, 4, 5].map((l) => shiftsFor(DEFAULT_SETTINGS, l as 1, "2026-12-22"))).toEqual([1, 2, 1, 1, 1]);
  });
  it("a per-date override wins over the line's default", () => {
    expect(shiftsFor(s, 1, "2026-12-23")).toBe(1);
    expect(shiftsFor(s, 1, "2026-12-24")).toBe(2);
  });
});

describe("splitShifts", () => {
  const items = [it_("1", 8, "2026-12-24"), it_("2", 6, "2026-12-22"), it_("3", 5, null), it_("4", 7, "2026-12-22"), it_("5", 4, "2026-12-23")];

  it("one shift: everything in day, evening empty", () => {
    const r = splitShifts(items, 1, 1, 100, []);
    expect(ids(r.day).sort()).toEqual(["1", "2", "3", "4", "5"]);
    expect(r.evening).toEqual([]);
    expect(r).toMatchObject({ usedPallets: { day: 30, evening: 0 }, capacityPallets: 100, over: false, spare: 70 });
  });
  it("two shifts: day fills up to capacity, EARLIEST SHORTAGE first (ties: larger requirement, then article no.); the rest goes to evening", () => {
    const r = splitShifts(items, 1, 2, 15, []);
    // order: 4 (22nd, 7), 2 (22nd, 6), 5 (23rd), 1 (24th), 3 (no shortage)
    expect(ids(r.day)).toEqual(["4", "2"]); // 7 + 6 = 13; next (4 pallets) would be 17 > 15
    expect(ids(r.evening)).toEqual(["5", "1", "3"]); // 4 + 8 + 5 = 17 > 15 evening capacity
    expect(r.usedPallets).toEqual({ day: 13, evening: 17 });
    expect(r).toMatchObject({ capacityPallets: 30, over: true, spare: 0, overBy: 2, warning: "over_capacity" });
  });
  it("ties on shortage and requirement keep the lower article number first", () => {
    const r = splitShifts([it_("20", 5, "2026-12-22"), it_("3", 5, "2026-12-22")], 1, 2, 5, []);
    expect(ids(r.day)).toEqual(["3"]);
    expect(ids(r.evening)).toEqual(["20"]);
  });
  it("never drops quantity: the sum of day + evening is the input, even over capacity", () => {
    const r = splitShifts(items, 1, 2, 3, []);
    expect(ids([...r.day, ...r.evening]).sort()).toEqual(["1", "2", "3", "4", "5"]);
    expect(r.over).toBe(true);
    expect(r.day.length).toBeGreaterThan(0); // an item larger than a shift still gets a shift
  });
  it("manual moves win (to either shift) and count against that shift's capacity", () => {
    const r = splitShifts(items, 1, 2, 15, [{ date: "2026-12-22", productId: "3", shift: "day" }, { date: "2026-12-22", productId: "4", shift: "evening" }], { date: "2026-12-22" });
    expect(ids(r.day)).toContain("3");
    expect(ids(r.evening)).toContain("4");
    expect(r.usedPallets.day).toBe(r.day.reduce((s, i) => s + palletsOf(i), 0));
    // a move for another date is ignored
    expect(ids(splitShifts(items, 1, 2, 15, [{ date: "2026-12-23", productId: "3", shift: "day" }], { date: "2026-12-22" }).day)).toEqual(["4", "2"]);
    // with one shift a move to evening cannot happen: everything stays in day
    expect(splitShifts(items, 1, 1, 15, [{ date: "2026-12-22", productId: "4", shift: "evening" }], { date: "2026-12-22" }).evening).toEqual([]);
  });
  it("capacity not entered (null): nothing is split or invented, a warning says to enter it", () => {
    const r = splitShifts(items, 1, 2, null, []);
    expect(ids(r.day).sort()).toEqual(["1", "2", "3", "4", "5"]);
    expect(r).toMatchObject({ capacityPallets: null, over: false, spare: 0, warning: "capacity_not_entered" });
  });
  it("the same machine set-up (group) is kept: the split never changes an item", () => {
    const r = splitShifts(items, 1, 2, 15, []);
    for (const i of [...r.day, ...r.evening]) expect(i.info.group).toBe("Small");
    expect([...r.day, ...r.evening].every((i) => items.includes(i))).toBe(true);
  });
  it("empty input", () => expect(splitShifts([], 1, 2, 10, [])).toMatchObject({ day: [], evening: [], over: false, spare: 20 }));
});

describe("palletsOf / capacityExplanation", () => {
  it("pallets = cartons / pallet size (size 1 or unknown: cartons)", () => {
    expect(palletsOf(it_("1", 3, null))).toBe(3);
    expect(palletsOf({ ...it_("1", 3, null), palletSize: undefined })).toBe(30);
  });
  it("explains in sv and en", () => {
    const r = splitShifts([it_("1", 18, null)], 1, 2, 20, []);
    expect(capacityExplanation(r, "en")).toBe("Day 18 of 20 pallets; evening 0 of 20; spare 22.");
    expect(capacityExplanation(r, "sv")).toBe("Dag 18 av 20 pallar; kväll 0 av 20; ledigt 22.");
    expect(capacityExplanation(splitShifts([it_("1", 30, null)], 1, 1, 20, []), "en")).toContain("over capacity by 10 pallets");
    expect(capacityExplanation(splitShifts([it_("1", 3, null)], 1, 1, null, []), "en")).toContain("enter capacity");
    expect(capacityExplanation(splitShifts([it_("1", 3, null)], 1, 1, null, []), "sv")).toContain("ange kapacitet");
  });
});

describe("fillSuggestions: only suggestions, from spare capacity, closest to shortage first", () => {
  const cand = (id: string, o: Partial<PlanItem>): PlanItem => it_(id, 0, null, { quantity: 0, cartons: 0, rounded: 0, netRequirement: 0, palletSize: 10, ...o });
  const candidates = [
    cand("a", { shortageDate: "2026-12-30", position: 100, target: 100 }),
    cand("b", { shortageDate: "2026-12-24", position: 100, target: 100 }),
    cand("c", { shortageDate: null, position: 50, target: 120 }), // below target
    cand("d", { shortageDate: null, position: 500, target: 100 }), // plenty of stock: last
    cand("e", { shortageDate: "2026-12-23", info: { line: 1, group: "Small", flexible: true } }), // flexible: never suggested
    cand("f", { shortageDate: "2026-12-23", palletSize: 1 }), // no pallet size: cannot suggest a pallet
  ];
  it("orders by earliest shortage, then below target, and stops at the spare capacity (one pallet each)", () => {
    const r = fillSuggestions(candidates, 3, "en");
    expect(ids(r)).toEqual(["b", "a", "c"]);
    expect(r.every((i) => i.quantity === 10)).toBe(true); // one whole pallet
    expect(r[0].explanation).toContain("Suggestion");
    expect(r[0].explanation).toContain("2026-12-24");
    expect(fillSuggestions(candidates, 3, "sv")[0].explanation).toContain("Förslag");
  });
  it("no spare capacity or none entered: no suggestions", () => {
    expect(fillSuggestions(candidates, 0, "en")).toEqual([]);
    expect(fillSuggestions([], 5, "en")).toEqual([]);
  });
  it("is pure: the candidates are not changed", () => {
    const before = JSON.stringify(candidates);
    fillSuggestions(candidates, 5, "en");
    expect(JSON.stringify(candidates)).toBe(before);
  });
});

describe("pallet numbers are rounded in the output", () => {
  it("no floating point noise in used, over and spare", () => {
    const third = { ...it_("1", 1, null), quantity: 70, palletSize: 30 }; // 2.3333... pallets
    const r = splitShifts([third, { ...third, id: "2" }], 1, 2, 20, []);
    expect(r.usedPallets.day).toBe(4.67);
    expect(r.spare).toBe(35.33);
    const over = splitShifts([{ ...third, quantity: 700 }], 1, 1, 10, []); // 23.333 pallets
    expect(over.usedPallets.day).toBe(23.33);
    expect(over.overBy).toBe(13.33);
  });
});
