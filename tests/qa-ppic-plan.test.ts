// QA: PPIC wiring in the plan: shifts per line, Hinkar (line 5) placement, adjustments in plan AND inventory, sv/en.
import { describe, expect, it } from "vitest";
import { computeInventory } from "@/lib/inventory-model";
import { localiseShifts, planWithRegister } from "@/lib/plan-extras";
import { resolveInfo, type Register } from "@/lib/products";
import { LINES, type Cell, type PlanItem } from "@/lib/planning";
import { DEFAULT_SETTINGS, type Adjustment, type AppSettings } from "@/lib/settings-types";

const DAYS = ["MÅN", "TIS", "ONS", "TOR", "FRE", "LÖR", "SÖN"];
type Prod = [number, string, Cell, number[], number[]?];
function sheet(name: string, products: Prod[]) {
  const header: Cell[] = ["Artikelnr", "Artikel"];
  DAYS.forEach((d, i) => { if (i === 0) header.push("Inv. Jeeves"); if (i < 5) header.push("Ordersum."); header.push("Saldo", `Plan ${d}`, "K"); });
  const rows = products.map(([id, nm, inv, orders, plan = []]) => {
    const row: Cell[] = [id, nm];
    DAYS.forEach((_, i) => { if (i === 0) row.push(inv); if (i < 5) row.push(0); row.push(0, plan[i] ?? 0, orders[i] ?? 0); });
    return row;
  });
  return { name, rows: [header, ...rows] as Cell[][] };
}
const MON = (n: number) => [n, 0, 0, 0, 0, 0, 0];
const settings = (patch: (s: AppSettings) => void = () => {}): AppSettings => { const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as AppSettings; patch(s); return s; };

const PRODUCTS: Prod[] = [
  [1, "Hummus Original 275gx6", 0, MON(600)], [2, "Hummus Hot 150gx6", 0, MON(200)], [3, "Hinkar Hummus 5kg", 0, MON(300), [250]],
  [4, "Falafel Fryst 2kgx2", 0, MON(400)], [5, "Ompackning Oliver 1kg", 0, MON(100)],
];
const register: Register = { "1": { allergen: "Sesam", cartonCount: 100 }, "2": { allergen: "Sesam", cartonCount: 100 }, "3": { allergen: "", cartonCount: 50 }, "4": { allergen: "Gluten", cartonCount: 100 }, "5": { allergen: "Mjölk", cartonCount: 100 } };
const cartonCounts = Object.fromEntries(Object.entries(register).map(([id, r]) => [id, r.cartonCount!]));
const plan = (s: AppSettings = settings(), products: Prod[] = PRODUCTS, reg: Register = register, basis: "suggestion" | "orders" = "suggestion") =>
  planWithRegister([sheet("652", products)], "2026-12-21", (p) => resolveInfo(reg, p.id, p.name), 0, basis, reg, {}, { cartonCounts: Object.fromEntries(Object.entries(reg).map(([id, r]) => [id, r.cartonCount ?? 0]).filter(([, n]) => n)) }, s);
const all = (r: ReturnType<typeof plan>) => r.lines.flatMap((l) => l.items);

describe("Hinkar (line 5) in the plan", () => {
  it("is a section on line 5 at the BOTTOM: lines are ordered 1..5 and the Hinkar item is on line 5", () => {
    const r = plan();
    expect(r.lines.map((l) => l.line)).toEqual([1, 2, 3, 4, 5]);
    expect(LINES[LINES.length - 1]).toBe(5);
    expect(r.lines[4].items.map((i) => i.id)).toEqual(["3"]);
    expect(r.shifts!.map((s) => s.line)).toEqual([1, 2, 3, 4, 5]);
  });
  it("has the normal calculation (whole pallets of its cartonCount) with the planner's Plan next to the quantity", () => {
    const h = plan().lines[4].items[0];
    expect(h).toMatchObject({ palletSize: 50, rounded: 300, quantity: 300, plannerPlan: 250 });
  });
  it("has its OWN capacity and shifts; over capacity is flagged and nothing is dropped; no fill suggestions", () => {
    const r = plan(settings((s) => { s.capacity.lines[1] = { shifts: 2, palletsPerShift: 1, shiftOverrides: {} }; s.capacity.lines[5] = { shifts: 2, palletsPerShift: 1, shiftOverrides: {} }; }));
    const h = r.shifts![4];
    expect(h).toMatchObject({ line: 5, count: 2, palletsPerShift: 1, over: true, warning: "over_capacity", spare: 0 });
    expect(h.day.map((i) => i.id)).toEqual(["3"]);
    expect(h.fillSuggestions).toEqual([]);
  });
  it("never counts toward the hummus line's capacity", () => {
    const withH = plan(settings((s) => { s.capacity.lines[1] = { shifts: 2, palletsPerShift: 10, shiftOverrides: {} }; }));
    const without = plan(settings((s) => { s.capacity.lines[1] = { shifts: 2, palletsPerShift: 10, shiftOverrides: {} }; }), PRODUCTS.filter(([id]) => id !== 3));
    expect(withH.shifts![0].usedPallets).toEqual(without.shifts![0].usedPallets);
  });
  it("is never in needsManualAdd, even when it carries a group and another group is chosen", () => {
    const reg: Register = { ...register, "3": { ...register["3"], group: "Small", line: 5 } };
    const r = plan(settings(), PRODUCTS, reg);
    expect((r.needsManualAdd ?? []).map((i) => i.id)).not.toContain("3");
    expect(all(r).map((i) => i.id)).toContain("3");
  });
  it("is always on the plan when it is on the workbook, even when stock covers it (quantity 0, Plan still shown)", () => {
    const covered: Prod[] = PRODUCTS.map((p) => (p[0] === 3 ? [3, "Hinkar Hummus 5kg", 5000, MON(10), [250]] : p));
    const h = plan(settings(), covered).lines[4].items;
    expect(h.map((i) => i.id)).toEqual(["3"]);
    expect(h[0].quantity).toBe(0);
    expect(h[0].plannerPlan).toBe(250);
  });
  it("is chosen/left alone by groups: the line-1 group choice does not mention it", () => {
    const r = plan();
    expect(r.groups!.map((g) => g.line).sort()).toEqual([1, 2]);
  });
});

describe("shifts in the plan result", () => {
  it("every line has a shift entry; the default has one shift on lines 1, 3, 4, 5 and two on line 2; capacity not entered gives no split", () => {
    const r = plan();
    expect(r.shifts!.map((s) => s.count)).toEqual([1, 2, 1, 1, 1]);
    const l2 = r.shifts![1];
    expect(l2).toMatchObject({ palletsPerShift: null, warning: "capacity_not_entered", evening: [] });
    expect(l2.day.map((i) => i.id)).toEqual(["4"]);
  });
  it("with capacity entered on a two-shift line the plan splits into Day and Kväll and keeps every item", () => {
    const prods: Prod[] = [[1, "Hummus Original 275gx6", 0, MON(400)], [2, "Hummus Medium 275gx6", 0, MON(400)], [6, "Hummus Big 275gx6", 0, MON(400)]];
    const reg: Register = Object.fromEntries(prods.map(([id]) => [String(id), { cartonCount: 100, allergen: "Sesam" }])) as Register;
    const r = plan(settings((s) => { s.capacity.lines[1] = { shifts: 2, palletsPerShift: 8, shiftOverrides: {} }; }), prods, reg);
    const l1 = r.shifts![0];
    expect(l1.day.length + l1.evening.length).toBe(3);
    expect(l1.usedPallets.day).toBeLessThanOrEqual(8 + 1e-9);
    expect(l1.usedPallets.day + l1.usedPallets.evening).toBeCloseTo(12);
    expect(l1.over).toBe(false);
    expect(l1.spare).toBeCloseTo(4);
    expect(l1.evening.length).toBeGreaterThan(0);
  });
  it("over capacity keeps all the quantity and says so; the plan total is unchanged by capacity settings", () => {
    const base = plan();
    const tight = plan(settings((s) => { s.capacity.lines[1] = { shifts: 1, palletsPerShift: 1, shiftOverrides: {} }; }));
    expect(tight.shifts![0]).toMatchObject({ over: true, warning: "over_capacity" });
    expect(tight.shifts![0].overBy).toBeGreaterThan(0);
    expect(tight.totalCartons).toBe(base.totalCartons);
    expect(all(tight).map((i) => [i.id, i.quantity])).toEqual(all(base).map((i) => [i.id, i.quantity]));
  });
  it("a manual move to the evening is honoured for the plan date and for no other date", () => {
    const prods: Prod[] = [[1, "Hummus Original 275gx6", 0, MON(300)], [2, "Hummus Medium 275gx6", 0, MON(300)]];
    const reg: Register = { "1": { cartonCount: 100 }, "2": { cartonCount: 100 } } as Register;
    const cap = (moveDate: string) => settings((s) => { s.capacity.lines[1] = { shifts: 2, palletsPerShift: 10, shiftOverrides: {} }; s.shiftMoves = [{ date: moveDate, productId: "1", shift: "evening" }]; });
    expect(plan(cap("2026-12-21"), prods, reg).shifts![0].evening.map((i) => i.id)).toEqual(["1"]);
    expect(plan(cap("2026-12-22"), prods, reg).shifts![0].evening).toEqual([]);
  });
  it("a per-date override changes the shift count for that date only", () => {
    const o = (d: string) => settings((s) => { s.capacity.lines[1] = { shifts: 1, palletsPerShift: 10, shiftOverrides: { [d]: 2 } }; });
    expect(plan(o("2026-12-21")).shifts![0].count).toBe(2);
    expect(plan(o("2026-12-22")).shifts![0].count).toBe(1);
  });
  it("the allergen order is a permutation of the shift's items and lists same-allergen products together", () => {
    const prods: Prod[] = [[1, "Hummus A 275gx6", 0, MON(300)], [2, "Hummus B 275gx6", 0, MON(300)], [6, "Hummus C 275gx6", 0, MON(300)]];
    const reg = { "1": { cartonCount: 100, allergen: "Sesam" }, "2": { cartonCount: 100, allergen: "Gluten" }, "6": { cartonCount: 100, allergen: "Sesam" } } as Register;
    const l1 = plan(settings(), prods, reg).shifts![0];
    expect(l1.allergenOrder.day.slice().sort()).toEqual(["1", "2", "6"]);
    expect(l1.allergenOrder.changes.day).toBe(1);
    expect(l1.allergenOrder.explanation).toMatch(/allergen change/);
  });
  it("a planner's allergen order override is respected (and bad ids are ignored, nothing lost)", () => {
    const prods: Prod[] = [[1, "Hummus A 275gx6", 0, MON(300)], [2, "Hummus B 275gx6", 0, MON(300)]];
    const reg = { "1": { cartonCount: 100, allergen: "Sesam" }, "2": { cartonCount: 100, allergen: "Sesam" } } as Register;
    const o = settings((s) => { s.allergenOrderOverrides = [{ date: "2026-12-21", line: 1, shift: "day", order: ["2", "999", "1"] }]; });
    expect(plan(o, prods, reg).shifts![0].allergenOrder.day).toEqual(["2", "1"]);
  });
  it("sv and en texts: localiseShifts changes the sentences, never the numbers", () => {
    const r = plan(settings((s) => { s.capacity.lines[1] = { shifts: 2, palletsPerShift: 5, shiftOverrides: {} }; }));
    const en = localiseShifts(r.shifts!, "en"), sv = localiseShifts(r.shifts!, "sv");
    expect(en[0].explanation).toMatch(/Day .* of 5 pallets/); expect(sv[0].explanation).toMatch(/Dag .* av 5 pallar/);
    expect(en[4].explanation).toContain("enter capacity"); expect(sv[4].explanation).toContain("ange kapacitet"); // Hinkar: its own capacity, not entered
    for (let i = 0; i < 5; i++) { expect(sv[i].usedPallets).toEqual(en[i].usedPallets); expect(sv[i].day.map((x: PlanItem) => x.id)).toEqual(en[i].day.map((x: PlanItem) => x.id)); }
    expect(sv[0].allergenOrder.explanation).toMatch(/allergenbyte/); expect(en[0].allergenOrder.explanation).toMatch(/allergen change/);
  });
});

describe("forecast adjustments reach the plan AND the inventory view the same way", () => {
  const adj: Adjustment = { id: "promo", scope: { type: "product", id: "1" }, mode: "percent", value: 100, from: "2026-12-21", to: "2026-12-21", reason: "promotion" };
  const withAdj = settings((s) => { s.adjustments = [adj]; });
  it("plan: the adjusted product needs more, others are untouched, the explanation names the adjustment", () => {
    const base = plan(), adjusted = plan(withAdj);
    const get = (r: typeof base, id: string) => all(r).find((i) => i.id === id)!;
    expect(get(adjusted, "1").rounded).toBeGreaterThan(get(base, "1").rounded!);
    expect(get(adjusted, "5").rounded).toBe(get(base, "5").rounded);
    expect(get(adjusted, "1").adjustments).toEqual(["+100% promotion"]);
    expect(adjusted.adjustmentsApplied).toEqual([{ adjustmentId: "promo", productId: "1", label: "+100% promotion" }]);
    expect(base.adjustmentsApplied).toBeUndefined();
  });
  it("inventory view: identical net requirement and recommended as the plan for the same adjusted product", () => {
    const sheets = [sheet("652", PRODUCTS)];
    const inv = computeInventory({ sheets, date: "2026-12-21", movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 7, cartonCounts, adjustments: [adj] } as Parameters<typeof computeInventory>[0]);
    const i1 = inv.items.find((i) => i.id === "1")!, p1 = all(plan(withAdj)).find((i) => i.id === "1")!;
    expect(p1.netRequirement).toBe(i1.netRequirement);
    expect(p1.rounded).toBe(i1.recommended);
    expect(i1.adjustmentsApplied.map((a) => a.label)).toEqual(["+100% promotion"]);
    expect(i1.explanation).toContain("+100% promotion");
  });
  it("removal: an empty adjustments list gives the original numbers again", () => {
    const base = plan(), removed = plan(settings((s) => { s.adjustments = [adj]; s.adjustments = []; }));
    expect(all(removed).map((i) => [i.id, i.rounded])).toEqual(all(base).map((i) => [i.id, i.rounded]));
  });
  it("an adjustment outside its date range or for a line without the product changes nothing", () => {
    const base = plan();
    for (const a of [{ ...adj, from: "2026-12-23", to: "2026-12-24" }, { ...adj, scope: { type: "line" as const, line: 3 as const } }]) {
      const r = plan(settings((s) => { s.adjustments = [a]; }));
      expect(all(r).map((i) => [i.id, i.rounded])).toEqual(all(base).map((i) => [i.id, i.rounded]));
    }
  });
  it("a line adjustment applies to every product of that line (Hinkar included when targeted)", () => {
    const base = plan(), adjusted = plan(settings((s) => { s.adjustments = [{ ...adj, id: "l5", scope: { type: "line", line: 5 } }]; }));
    expect(all(adjusted).find((i) => i.id === "3")!.rounded).toBeGreaterThan(all(base).find((i) => i.id === "3")!.rounded!);
  });
});

describe("review findings, probed", () => {
  it("fixed: an allergen order override with a repeated article number does not list the product twice", () => {
    const prods: Prod[] = [[1, "Hummus A 275gx6", 0, MON(300)], [2, "Hummus B 275gx6", 0, MON(300)]];
    const reg = { "1": { cartonCount: 100, allergen: "Sesam" }, "2": { cartonCount: 100, allergen: "Sesam" } } as Register;
    const o = settings((s) => { s.allergenOrderOverrides = [{ date: "2026-12-21", line: 1, shift: "day", order: ["1", "1", "2"] }]; });
    expect(plan(o, prods, reg).shifts![0].allergenOrder.day).toEqual(["1", "2"]);
  });
});
