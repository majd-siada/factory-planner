// QA: PPIC pure modules: capacity & shifts, fill suggestions, allergen sequencing, forecast adjustments, Hinkar (line 5).
import { describe, expect, it } from "vitest";
import { capacityExplanation, fillSuggestions, palletsOf, shiftsFor, splitShifts } from "@/lib/capacity";
import { allergenKey, sequenceByAllergen } from "@/lib/allergen-sequence";
import { adjustmentLabel, applyAdjustments } from "@/lib/adjustments";
import { HINKAR_LINE, isCapacityLine, isHinkarName } from "@/lib/lines";
import { defaultsFromName } from "@/lib/products";
import { suggestLine, type PlanItem } from "@/lib/planning";
import { DEFAULT_SETTINGS, type Adjustment, type AppSettings, type ShiftMove } from "@/lib/settings-types";
import type { DemandDay } from "@/lib/inventory";

let seq = 0;
/** A plan item: `pallets` pallets of 100 cartons. */
const it_ = (id: string, pallets: number, o: Partial<PlanItem> = {}): PlanItem => ({
  id, product: `P${id}`, cartons: pallets * 100, stock: 0, orders: pallets * 100, ordersAhead: 0, plannerPlan: 0, quantity: pallets * 100, info: {},
  palletSize: 100, rounded: pallets * 100, pallets, netRequirement: pallets * 100, ...o,
});
const ids = (xs: PlanItem[]) => xs.map((i) => i.id);

describe("shiftsFor", () => {
  const s: AppSettings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  it("defaults: line 2 runs two shifts, lines 1,3,4,5 one; a per-date override wins only on that date", () => {
    expect([1, 2, 3, 4, 5].map((l) => shiftsFor(s, l as 1, "2026-12-22"))).toEqual([1, 2, 1, 1, 1]);
    s.capacity.lines[1].shiftOverrides["2026-12-23"] = 2;
    expect(shiftsFor(s, 1, "2026-12-23")).toBe(2);
    expect(shiftsFor(s, 1, "2026-12-22")).toBe(1);
    s.capacity.lines[2].shiftOverrides["2026-12-24"] = 1;
    expect(shiftsFor(s, 2, "2026-12-24")).toBe(1);
  });
  it("no capacity number is invented: every line starts with palletsPerShift null", () => {
    for (const l of [1, 2, 3, 4, 5] as const) expect(DEFAULT_SETTINGS.capacity.lines[l].palletsPerShift).toBeNull();
  });
});

describe("splitShifts", () => {
  it("one shift: everything in day, evening empty", () => {
    const r = splitShifts([it_("1", 5), it_("2", 9)], 1, 1, 6, []);
    expect(ids(r.day).sort()).toEqual(["1", "2"]); expect(r.evening).toEqual([]);
    expect(r.over).toBe(true); expect(r.overBy).toBeCloseTo(8); expect(r.warning).toBe("over_capacity");
  });
  it("two shifts: day fills by EARLIEST shortage first, the remainder goes to the evening", () => {
    const items = [it_("1", 4, { shortageDate: "2026-12-26" }), it_("2", 4, { shortageDate: "2026-12-23" }), it_("3", 4, { shortageDate: "2026-12-24" })];
    const r = splitShifts(items, 1, 2, 8, []);
    expect(ids(r.day)).toEqual(["2", "3"]);
    expect(ids(r.evening)).toEqual(["1"]);
    expect(r.usedPallets).toEqual({ day: 8, evening: 4 });
    expect(r).toMatchObject({ over: false, capacityPallets: 16, spare: 4, warning: null });
  });
  it("no shortage sorts last; ties go to the LARGER requirement, then the lower article number", () => {
    const r = splitShifts([it_("9", 2), it_("5", 2, { shortageDate: "2026-12-30" }), it_("7", 3, { shortageDate: "2026-12-30" }), it_("3", 3, { shortageDate: "2026-12-30" })], 1, 2, 100, []);
    expect(ids(r.day)).toEqual(["3", "7", "5", "9"]);
  });
  it("strict priority: once an urgent item does not fit, less urgent small ones do not jump the queue", () => {
    const items = [it_("1", 3, { shortageDate: "2026-12-22" }), it_("2", 6, { shortageDate: "2026-12-23" }), it_("3", 1, { shortageDate: "2026-12-24" })];
    const r = splitShifts(items, 1, 2, 5, []);
    expect(ids(r.day)).toEqual(["1"]);
    expect(ids(r.evening)).toEqual(["2", "3"]);
  });
  it("an item bigger than a whole shift still goes to the day shift (never lost), and over capacity is flagged with the amount", () => {
    const r = splitShifts([it_("1", 12, { shortageDate: "2026-12-22" })], 1, 2, 8, []);
    expect(ids(r.day)).toEqual(["1"]);
    expect(r).toMatchObject({ over: true, warning: "over_capacity", spare: 0 });
    expect(r.overBy).toBeCloseTo(4);
  });
  it("manual moves win, only for their own date, and the rest is split around them", () => {
    const items = [it_("1", 4, { shortageDate: "2026-12-22" }), it_("2", 4, { shortageDate: "2026-12-23" }), it_("3", 4, { shortageDate: "2026-12-24" })];
    const moves: ShiftMove[] = [{ date: "2026-12-22", productId: "1", shift: "evening" }, { date: "2026-12-29", productId: "3", shift: "evening" }];
    const r = splitShifts(items, 1, 2, 8, moves, { date: "2026-12-22" });
    expect(ids(r.evening)).toContain("1"); // the urgent product was moved to the evening on its date
    expect(ids(r.day)).toEqual(["2", "3"]); // the move for another date is ignored
    const other = splitShifts(items, 1, 2, 8, moves, { date: "2026-12-29" });
    expect(ids(other.evening)).toContain("3");
  });
  it("a manual move to the day shift beats capacity (over is flagged, nothing dropped)", () => {
    const items = [it_("1", 6), it_("2", 6)];
    const r = splitShifts(items, 1, 2, 6, [{ date: "d", productId: "2", shift: "day" }], { date: "d" });
    expect(ids(r.day)).toContain("2");
    expect(ids([...r.day, ...r.evening]).sort()).toEqual(["1", "2"]);
  });
  it("capacity not entered (null): no split, everything in day, warning capacity_not_entered, never invented", () => {
    const r = splitShifts([it_("1", 5), it_("2", 5)], 1, 2, null, []);
    expect(r.evening).toEqual([]);
    expect(r).toMatchObject({ warning: "capacity_not_entered", capacityPallets: null, over: false, overBy: 0, spare: 0 });
  });
  it("empty line: spare = whole capacity", () => {
    expect(splitShifts([], 1, 2, 8, [])).toMatchObject({ spare: 16, over: false, usedPallets: { day: 0, evening: 0 } });
  });
  it("the group is not changed by the split: items come back untouched (same objects)", () => {
    const a = it_("1", 4, { info: { group: "Small", line: 1 } });
    const r = splitShifts([a], 1, 2, 8, []);
    expect(r.day[0]).toBe(a);
  });
  it("PROPERTY: nothing is lost or duplicated; day capacity holds unless a single item is bigger; priority order respected", () => {
    let seed = 5; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let t = 0; t < 400; t++) {
      const n = rnd(9);
      const items = Array.from({ length: n }, (_, k) => it_(String(100 + k), 1 + rnd(8), rnd(3) === 0 ? {} : { shortageDate: `2026-12-${22 + rnd(8)}` }));
      const cap = rnd(6) === 0 ? null : 1 + rnd(14), count = (rnd(2) + 1) as 1 | 2;
      const r = splitShifts(items, 1, count, cap, []);
      const ctx = JSON.stringify({ items: items.map((i) => [i.id, i.pallets, i.shortageDate]), cap, count });
      expect(ids([...r.day, ...r.evening]).sort(), ctx).toEqual(ids(items).sort());
      expect(r.usedPallets.day + r.usedPallets.evening, ctx).toBeCloseTo(items.reduce((s, i) => s + palletsOf(i), 0));
      if (count === 1 || cap === null) expect(r.evening, ctx).toEqual([]);
      if (count === 2 && cap !== null && r.day.length > 1) expect(r.usedPallets.day, ctx).toBeLessThanOrEqual(cap + 1e-9);
      if (r.over) expect(r.overBy, ctx).toBeGreaterThan(0); else expect(r.overBy, ctx).toBe(0);
      if (count === 2 && cap !== null && r.evening.length > 0) {
        // every day item is at least as urgent as every evening item
        const urgency = (i: PlanItem) => i.shortageDate ?? "9999-12-31";
        expect(Math.max(...r.day.map((i) => (urgency(i) < "9" ? Number(urgency(i).slice(8)) : 99))) <= Math.min(...r.evening.map((i) => (urgency(i) < "9" ? Number(urgency(i).slice(8)) : 99))), ctx).toBe(true);
      }
    }
  });
});

describe("capacityExplanation (sv/en)", () => {
  const base = { usedPallets: { day: 18, evening: 6 }, capacityPallets: 40, over: false, overBy: 0, spare: 16, perShift: 20 };
  it("fits: day/evening used, spare", () => {
    expect(capacityExplanation(base, "en")).toBe("Day 18 of 20 pallets; evening 6 of 20; spare 16.");
    expect(capacityExplanation(base, "sv")).toBe("Dag 18 av 20 pallar; kväll 6 av 20; ledigt 16.");
  });
  it("over capacity says by how much", () => {
    const over = { ...base, usedPallets: { day: 26, evening: 0 }, over: true, overBy: 6, spare: 0 };
    expect(capacityExplanation(over, "en")).toContain("over capacity by 6 pallets");
    expect(capacityExplanation(over, "sv")).toContain("över kapacitet med 6 pallar");
  });
  it("capacity not entered tells the planner to enter it, in both languages, with no invented number", () => {
    const none = { ...base, perShift: null, capacityPallets: null, spare: 0 };
    expect(capacityExplanation(none, "en")).toMatch(/enter capacity/i);
    expect(capacityExplanation(none, "sv")).toMatch(/ange kapacitet/i);
  });
});

describe("fillSuggestions: suggestions only, never silent", () => {
  const cands = [
    it_("1", 0, { shortageDate: "2026-12-26", position: 100, target: 300 }), it_("2", 0, { shortageDate: "2026-12-23", position: 0, target: 100 }),
    it_("3", 0, { position: 50, target: 400 }), it_("4", 0, { position: 0, target: 900 }),
    it_("5", 0, { info: { flexible: true }, shortageDate: "2026-12-22" }), it_("6", 0, { palletSize: 1, shortageDate: "2026-12-22" }), it_("7", 0, { palletSize: undefined, shortageDate: "2026-12-22" }),
  ];
  it("closest to a shortage first, then furthest below target; one whole pallet each; flexible and pallet size <= 1/unknown never suggested", () => {
    const r = fillSuggestions(cands, 10);
    expect(ids(r)).toEqual(["2", "1", "4", "3"]);
    for (const s of r) expect(s).toMatchObject({ quantity: 100, cartons: 100, rounded: 100, pallets: 1 });
  });
  it("at most floor(spare) suggestions; zero or negative spare gives none", () => {
    expect(fillSuggestions(cands, 2.9)).toHaveLength(2);
    expect(fillSuggestions(cands, 0)).toEqual([]);
    expect(fillSuggestions(cands, -3)).toEqual([]);
    expect(fillSuggestions([], 5)).toEqual([]);
  });
  it("never silent: the inputs are not mutated and each suggestion carries a reason in the right language", () => {
    const snapshot = JSON.stringify(cands);
    const en = fillSuggestions(cands, 4, "en"), sv = fillSuggestions(cands, 4, "sv");
    expect(JSON.stringify(cands)).toBe(snapshot);
    for (const s of en) expect(s.explanation).toMatch(/^Suggestion: make 1 pallet \(100 cartons\)/);
    for (const s of sv) expect(s.explanation).toMatch(/^Förslag: gör 1 pall \(100 kartonger\)/);
    expect(en[0].explanation).toContain("2026-12-23");
  });
});

describe("allergen sequencing", () => {
  it("allergenKey normalises: case, spaces, order, duplicates, separators; empty/none words are 'none'", () => {
    expect(allergenKey("Sesam, Mjölk")).toBe(allergenKey("mjölk ; SESAM"));
    expect(allergenKey("Sesam och Mjölk")).toBe(allergenKey("Mjölk+Sesam"));
    expect(allergenKey("sesam,sesam")).toBe("sesam");
    for (const empty of ["", "  ", "none", "Ingen", "-", undefined, null]) expect(allergenKey(empty as string)).toBe("none");
    expect(allergenKey("Sesam")).not.toBe(allergenKey("Sesam, Mjölk"));
  });
  it.fails("BUG (low) (remove .fails when fixed): 'N/A' means no allergen, but '/' is a separator so it becomes the two allergens 'a' and 'n'", () => {
    expect(allergenKey("N/A")).toBe("none");
    expect(allergenKey("n/a")).toBe("none");
  });
  const mk = (id: string, shortage?: string): PlanItem => it_(id, 1, shortage ? { shortageDate: shortage } : {});
  it("same allergen set runs consecutively; the set that runs out first starts; changes = distinct sets - 1", () => {
    const allergens: Record<string, string> = { a: "Sesam", b: "", c: "Sesam", d: "Mjölk", e: "", f: "Sesam, Mjölk" };
    const items = [mk("a", "2026-12-25"), mk("b"), mk("c", "2026-12-23"), mk("d", "2026-12-24"), mk("e"), mk("f")];
    const r = sequenceByAllergen(items, (i) => allergens[i.id]);
    expect(r.order).toEqual(["c", "a", "d", "b", "e", "f"]); // sets without a shortage keep input order of their first member
    expect(r.changes).toBe(3); // 4 distinct sets
    expect(r.before).toBeGreaterThan(r.changes);
  });
  it("PROPERTY: a permutation of the input; same-set items contiguous; the minimum number of changes; deterministic", () => {
    let seed = 9; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const pool = ["", "Sesam", "Mjölk", "Sesam, Mjölk", "mjölk,sesam", "Gluten", "ingen", "Nötter"];
    for (let t = 0; t < 300; t++) {
      const items = Array.from({ length: rnd(12) }, (_, k) => mk(String(k), rnd(3) === 0 ? undefined : `2026-12-${22 + rnd(8)}`));
      const al = new Map(items.map((i) => [i.id, pool[rnd(pool.length)]]));
      const r = sequenceByAllergen(items, (i) => al.get(i.id));
      const ctx = JSON.stringify([...al]);
      expect([...r.order].sort(), ctx).toEqual(items.map((i) => i.id).sort());
      const keys = r.order.map((id) => allergenKey(al.get(id)));
      const seen = new Set<string>(); let prev: string | undefined;
      for (const k of keys) { if (k !== prev) { expect(seen.has(k), `${k} appears twice, not contiguous; ${ctx}`).toBe(false); seen.add(k); } prev = k; }
      expect(r.changes, ctx).toBe(Math.max(0, new Set(keys).size - 1));
      expect(r.changes).toBeLessThanOrEqual(r.before);
      expect(sequenceByAllergen(items, (i) => al.get(i.id)).order, "deterministic").toEqual(r.order);
    }
  });
  it("explanation exists in sv and en with the counts; empty list is fine", () => {
    const items = [mk("1"), mk("2")];
    const en = sequenceByAllergen(items, () => "", "en"), sv = sequenceByAllergen(items, () => "", "sv");
    expect(en.explanation).toMatch(/0 allergen changes/); expect(sv.explanation).toMatch(/0 allergenbyten/);
    expect(sequenceByAllergen([], () => "", "en")).toMatchObject({ order: [], changes: 0, before: 0 });
  });
});

describe("applyAdjustments (the single place that changes the forecast)", () => {
  const days = (n: number[]): DemandDay[] => n.map((orders, i) => ({ date: `2026-12-2${2 + i}`, orders, source: "confirmed" as const }));
  const adj = (o: Partial<Adjustment>): Adjustment => ({ id: "a1", scope: { type: "product", id: "1" }, mode: "percent", value: 20, from: "2026-12-22", to: "2026-12-31", reason: "promotion", ...o });
  const run = (a: Adjustment[], line: 1 | null = 1, d = days([100, 100, 100, 100])) => applyAdjustments(d, a, { id: "1" }, line);
  it("percent: +20% on every day in range; label and delta", () => {
    const r = run([adj({})]);
    expect(r.days.map((d) => d.orders)).toEqual([120, 120, 120, 120]);
    expect(r.applied).toEqual([{ adjustmentId: "a1", delta: 80, label: "+20% promotion" }]);
  });
  it("absolute: cartons per day, negative allowed, a day never goes below 0", () => {
    expect(run([adj({ mode: "absolute", value: -50, reason: "holiday" })]).days.map((d) => d.orders)).toEqual([50, 50, 50, 50]);
    expect(run([adj({ mode: "absolute", value: -150 })]).days.map((d) => d.orders)).toEqual([0, 0, 0, 0]);
    expect(run([adj({ mode: "absolute", value: -50, reason: "holiday" })]).applied[0].label).toBe("-50 cartons/day holiday");
    expect(applyAdjustments(days([100]), [adj({ mode: "absolute", value: -50, reason: "holiday" })], { id: "1" }, 1, "sv").applied[0].label).toBe("-50 kartonger/dag holiday");
  });
  it("percent -100% empties the day; +0 changes nothing and is not reported", () => {
    expect(run([adj({ value: -100 })]).days.map((d) => d.orders)).toEqual([0, 0, 0, 0]);
    expect(run([adj({ value: 0 })]).applied).toEqual([]);
  });
  it("the date range is inclusive at both ends and nothing outside it changes", () => {
    const r = run([adj({ from: "2026-12-23", to: "2026-12-24" })]);
    expect(r.days.map((d) => d.orders)).toEqual([100, 120, 120, 100]);
  });
  it("scope: a product adjustment only hits that article; a line adjustment hits products of that line only", () => {
    expect(run([adj({ scope: { type: "product", id: "2" } })]).days.map((d) => d.orders)).toEqual([100, 100, 100, 100]);
    expect(run([adj({ scope: { type: "line", line: 1 } })], 1).days[0].orders).toBe(120);
    expect(run([adj({ scope: { type: "line", line: 2 } })], 1).days[0].orders).toBe(100);
    expect(run([adj({ scope: { type: "line", line: 1 } })], null).days[0].orders).toBe(100); // unknown line: no line match
  });
  it("several adjustments apply in list order and each is reported", () => {
    const r = run([adj({ id: "a", value: 10, reason: "x" }), adj({ id: "b", mode: "absolute", value: 5, reason: "y" })]);
    expect(r.days[0].orders).toBeCloseTo(115);
    expect(r.applied.map((a) => a.adjustmentId)).toEqual(["a", "b"]);
  });
  it("removal: dropping the adjustment from the list restores the original forecast", () => {
    const base = run([]).days.map((d) => d.orders);
    expect(base).toEqual([100, 100, 100, 100]);
    expect(run([adj({})]).days[0].orders).not.toBe(base[0]);
  });
  it("does not mutate its input", () => {
    const d = days([100, 100]); const snap = JSON.stringify(d);
    run([adj({})], 1, d);
    expect(JSON.stringify(d)).toBe(snap);
  });
  it("labels: percent without reason, fractional percent, negative percent", () => {
    expect(adjustmentLabel(adj({ reason: "" }))).toBe("+20%");
    expect(adjustmentLabel(adj({ value: -12.5, reason: "  sale  " }))).toBe("-12.5% sale");
  });
});

describe("line 5 Hinkar: detection, default line, and the removed 10 kg rule", () => {
  it.each(["Hinkar 2,5 kg", "hinkar 10 kg", "HINKAR", "Sevan Hummus Hinkar 5kg", "Hinkar"])("%s is line 5", (n) => {
    expect(isHinkarName(n)).toBe(true);
    expect(suggestLine(n)).toBe(HINKAR_LINE);
    expect(defaultsFromName(n).line).toBe(5);
  });
  it.each(["Hummus Original 275gx6", "Falafel 2kgx2", "Vitlök Pressad", "Hink", "Ompackning Oliver 1kg"])("%s is not line 5", (n) => {
    expect(isHinkarName(n)).toBe(false);
    expect(suggestLine(n)).not.toBe(5);
  });
  it("line 5 is outside capacity and shifts; lines 1-4 are inside", () => {
    expect(isCapacityLine(5)).toBe(false);
    for (const l of [1, 2, 3, 4]) expect(isCapacityLine(l)).toBe(true);
  });
  it("a Hinkar product gets no production group", () => {
    expect(defaultsFromName("Hummus Hinkar 5kg").group).toBeUndefined();
  });
  it("the 10 kg hummus is no longer flexible by default: it follows its register group like any hummus", () => {
    const d = defaultsFromName("Hummus Original 10kg");
    expect(d.flexible).toBeUndefined();
    expect(d.line).toBe(1);
    expect(d.group).toBe("Medium/Large");
  });
});
