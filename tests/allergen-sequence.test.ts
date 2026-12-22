import { describe, expect, it } from "vitest";
import { allergenKey, sequenceByAllergen } from "@/lib/allergen-sequence";
import type { PlanItem } from "@/lib/planning";

const mk = (id: string, allergen: string | undefined, shortage: string | null = null, quantity = 10): PlanItem => ({
  id, product: `P${id}`, cartons: quantity, stock: 0, orders: quantity, ordersAhead: 0, plannerPlan: 0, quantity, info: { line: 1, allergen }, shortageDate: shortage,
});
const allergenOf = (i: PlanItem) => i.info.allergen;
const changesOf = (items: PlanItem[]) => items.slice(1).filter((x, n) => allergenKey(allergenOf(x)) !== allergenKey(allergenOf(items[n]))).length;

describe("allergenKey", () => {
  it("is normalised and order-insensitive; empty = none", () => {
    expect(allergenKey("Sesam, Gluten")).toBe(allergenKey("gluten;sesam"));
    expect(allergenKey("Sesam/Gluten")).toBe(allergenKey(" GLUTEN , sesam "));
    expect(allergenKey("Sesam")).not.toBe(allergenKey("Sesam, Gluten"));
    for (const none of [undefined, "", "  ", "none", "Ingen", "-"]) expect(allergenKey(none)).toBe("none");
    expect(allergenKey("Sesam, sesam")).toBe(allergenKey("sesam")); // duplicates collapse
  });
});

describe("sequenceByAllergen", () => {
  it("puts products with the same allergen set next to each other, minimising allergen changes", () => {
    const items = [mk("1", "Sesam"), mk("2", undefined), mk("3", "Sesam"), mk("4", "Gluten, Sesam"), mk("5", "sesam, gluten"), mk("6", "")];
    const r = sequenceByAllergen(items, allergenOf);
    const ordered = r.order.map((id) => items.find((i) => i.id === id)!);
    expect(r.order.slice().sort()).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(r.changes).toBe(2); // 3 distinct sets: none, sesam, gluten+sesam
    expect(changesOf(ordered)).toBe(2);
    expect(r.before).toBe(changesOf(items)); // the unsequenced order had more
    expect(r.before).toBeGreaterThan(r.changes);
  });
  it("ties are stable by earliest shortage: the set that runs out first goes first; inside a set too", () => {
    const items = [mk("1", "A", "2026-12-26"), mk("2", "B", "2026-12-23"), mk("3", "A", "2026-12-22"), mk("4", "B", null)];
    expect(sequenceByAllergen(items, allergenOf).order).toEqual(["3", "1", "2", "4"]); // set A (earliest 22nd) first: 3, 1; then B: 2, 4
  });
  it("no shortage anywhere: stable input order", () => {
    const items = [mk("5", "X"), mk("3", "Y"), mk("9", "X")];
    expect(sequenceByAllergen(items, allergenOf).order).toEqual(["5", "9", "3"]);
  });
  it("empty and single-item inputs", () => {
    expect(sequenceByAllergen([], allergenOf)).toMatchObject({ order: [], changes: 0, before: 0 });
    expect(sequenceByAllergen([mk("1", "A")], allergenOf)).toMatchObject({ order: ["1"], changes: 0 });
  });
  it("explains in sv and en, with the numbers", () => {
    const items = [mk("1", "Sesam"), mk("2", undefined), mk("3", "Sesam")];
    const en = sequenceByAllergen(items, allergenOf, "en").explanation;
    expect(en).toContain("1 allergen change");
    expect(en).toContain("was 2");
    expect(sequenceByAllergen(items, allergenOf, "sv").explanation).toContain("1 allergenbyte");
    expect(sequenceByAllergen([mk("1", "A")], allergenOf, "en").explanation).toContain("0 allergen changes");
  });
  it("property: always a permutation, every allergen set contiguous, changes = distinct sets - 1 (the minimum)", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const pool = [undefined, "Sesam", "Gluten", "Sesam, Gluten", "gluten,sesam", "Mjölk", "", "Ägg, Mjölk"];
    for (let t = 0; t < 200; t++) {
      const n = Math.floor(rnd() * 12);
      const items = Array.from({ length: n }, (_, i) => mk(String(i + 1), pool[Math.floor(rnd() * pool.length)], rnd() < 0.5 ? null : `2026-12-${20 + Math.floor(rnd() * 9)}`));
      const r = sequenceByAllergen(items, allergenOf);
      expect(r.order.slice().sort()).toEqual(items.map((i) => i.id).sort());
      const ordered = r.order.map((id) => items.find((i) => i.id === id)!);
      const keys = ordered.map((i) => allergenKey(allergenOf(i)));
      const distinct = new Set(keys).size;
      expect(r.changes).toBe(Math.max(0, distinct - 1));
      expect(changesOf(ordered)).toBe(r.changes);
      for (const k of new Set(keys)) { const first = keys.indexOf(k), last = keys.lastIndexOf(k); expect(keys.slice(first, last + 1).every((x) => x === k)).toBe(true); }
    }
  });
});

describe("allergenKey: N/A is none", () => {
  it("does not split 'N/A' into two allergens", () => {
    for (const v of ["N/A", "n/a", " N/A ", "N/A, none"]) expect(allergenKey(v)).toBe("none");
    expect(allergenKey("sesam, N/A")).toBe(allergenKey("sesam"));
  });
});
