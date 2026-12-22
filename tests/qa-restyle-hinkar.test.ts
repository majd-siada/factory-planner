// QA restyle: Hinkar (line 5) has its OWN capacity and shifts; still no group, never needsManualAdd, no fill suggestions, quantity never dropped.
import { describe, expect, it } from "vitest";
import { computeKpis } from "@/lib/kpi";
import { planWithRegister } from "@/lib/plan-extras";
import { resolveInfo, type Register } from "@/lib/products";
import { sanitizeSettings } from "@/lib/settings-validation";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings-types";
import type { Cell } from "@/lib/planning";

const DAYS = ["MÅN", "TIS", "ONS", "TOR", "FRE", "LÖR", "SÖN"];
type Prod = [number, string, Cell, number[], number[]?];
function sheet(name: string, products: Prod[]) {
  const header: Cell[] = ["Artikelnr", "Artikel"];
  DAYS.forEach((d, i) => { if (i === 0) header.push("Inv. Jeeves"); if (i < 5) header.push("Ordersum."); header.push("Saldo", `Plan ${d}`, "K"); });
  const rows = products.map(([id, nm, inv, orders, plan = []]) => { const row: Cell[] = [id, nm]; DAYS.forEach((_, i) => { if (i === 0) row.push(inv); if (i < 5) row.push(0); row.push(0, plan[i] ?? 0, orders[i] ?? 0); }); return row; });
  return { name, rows: [header, ...rows] as Cell[][] };
}
const MON = (n: number) => [n, 0, 0, 0, 0, 0, 0];
const settings = (patch: (s: AppSettings) => void = () => {}): AppSettings => { const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as AppSettings; patch(s); return s; };
const PRODUCTS: Prod[] = [[1, "Hummus Original 275gx6", 0, MON(300)], [3, "Hinkar Hummus 5kg", 0, MON(500), [400]], [4, "Hinkar Tahini 2,5kg", 0, MON(400)], [5, "Hinkar Baba 1kg", 0, MON(200)]];
const register: Register = { "1": { cartonCount: 100, allergen: "Sesam" }, "3": { cartonCount: 100, allergen: "Sesam" }, "4": { cartonCount: 100, allergen: "Sesam" }, "5": { cartonCount: 100, allergen: "Mjölk" } };
const cc = Object.fromEntries(Object.entries(register).map(([id, r]) => [id, r.cartonCount!]));
const plan = (s: AppSettings, products: Prod[] = PRODUCTS) => planWithRegister([sheet("652", products)], "2026-12-21", (p) => resolveInfo(register, p.id, p.name), 0, "suggestion", register, {}, { cartonCounts: cc }, s);
const hinkar = (r: ReturnType<typeof plan>) => r.shifts!.find((s) => s.line === 5)!;
const l5 = (n: number | null, shifts: 1 | 2 = 1) => settings((s) => { s.capacity.lines[5] = { shifts, palletsPerShift: n, shiftOverrides: {} }; });

describe("Hinkar capacity row", () => {
  it("capacity not entered: one list, warning capacity_not_entered, nothing dropped", () => {
    const h = hinkar(plan(settings()));
    expect(h).toMatchObject({ line: 5, palletsPerShift: null, warning: "capacity_not_entered", over: false, evening: [] });
    expect(h.day.map((i) => i.id).sort()).toEqual(["3", "4", "5"]);
  });
  it("one shift with capacity: used pallets, spare, and over capacity with the quantity KEPT", () => {
    const roomy = hinkar(plan(l5(20)));
    expect(roomy).toMatchObject({ palletsPerShift: 20, over: false, warning: null });
    expect(roomy.usedPallets.day).toBeCloseTo(11); expect(roomy.spare).toBeCloseTo(9);
    const tight = hinkar(plan(l5(5)));
    expect(tight).toMatchObject({ over: true, warning: "over_capacity", spare: 0 });
    expect(tight.overBy).toBeCloseTo(6);
    expect(tight.day.map((i) => i.quantity).reduce((a, b) => a + b, 0)).toBe(1100); // 500 + 400 + 200: not cut
  });
  it("two shifts split Hinkar into Day and Kväll by the same earliest-shortage rule, in whole items", () => {
    const h = hinkar(plan(l5(6, 2)));
    expect(h.count).toBe(2);
    expect([...h.day, ...h.evening].map((i) => i.id).sort()).toEqual(["3", "4", "5"]);
    expect(h.usedPallets.day).toBeLessThanOrEqual(6 + 1e-9);
    expect(h.evening.length).toBeGreaterThan(0);
    expect(h.usedPallets.day + h.usedPallets.evening).toBeCloseTo(11);
  });
  it("a manual move of a Hinkar item to the evening is honoured for the plan date only", () => {
    const mv = (date: string) => settings((s) => { s.capacity.lines[5] = { shifts: 2, palletsPerShift: 50, shiftOverrides: {} }; s.shiftMoves = [{ date, productId: "3", shift: "evening" }]; });
    expect(hinkar(plan(mv("2026-12-21"))).evening.map((i) => i.id)).toEqual(["3"]);
    expect(hinkar(plan(mv("2026-12-22"))).evening).toEqual([]);
  });
  it("a per-date override switches Hinkar to two shifts for that date", () => {
    const o = (d: string) => settings((s) => { s.capacity.lines[5] = { shifts: 1, palletsPerShift: 6, shiftOverrides: { [d]: 2 } }; });
    expect(hinkar(plan(o("2026-12-21"))).count).toBe(2);
    expect(hinkar(plan(o("2026-12-22"))).count).toBe(1);
  });
  it("Hinkar capacity does not touch line 1's capacity or its totals, and the plan total does not change with capacity", () => {
    const base = plan(settings()), cap = plan(l5(2));
    expect(cap.shifts![0].usedPallets).toEqual(base.shifts![0].usedPallets);
    expect(cap.totalCartons).toBe(base.totalCartons);
  });
  it("still: no group, never in needsManualAdd, no fill suggestions, at the bottom, always listed (even when stock covers it)", () => {
    const r = plan(l5(100));
    expect(hinkar(r).fillSuggestions).toEqual([]);
    expect(r.lines.map((l) => l.line)).toEqual([1, 2, 3, 4, 5]);
    expect((r.needsManualAdd ?? []).map((i) => i.id)).toEqual([]);
    expect(r.groups!.map((g) => g.line).sort()).toEqual([1, 2]);
    const covered = plan(l5(100), PRODUCTS.map((p) => (p[0] === 3 ? [3, "Hinkar Hummus 5kg", 9000, MON(10), [400]] : p)) as Prod[]);
    expect(covered.lines[4].items.map((i) => i.id)).toContain("3");
  });
  it("allergen order inside Hinkar: same allergen together", () => {
    const h = hinkar(plan(l5(100)));
    expect(h.allergenOrder.day.slice(-1)[0]).toBe("5"); // Mjölk after the two Sesam products, or first; contiguous either way
    expect(h.allergenOrder.changes.day).toBe(1);
  });
  it("the explanation is localised and mentions the capacity (sv/en)", async () => {
    const { localiseShifts } = await import("@/lib/plan-extras");
    const r = plan(l5(5));
    expect(localiseShifts(r.shifts!, "en")[4].explanation).toMatch(/over capacity by/);
    expect(localiseShifts(r.shifts!, "sv")[4].explanation).toMatch(/över kapacitet med/);
  });
});

describe("Hinkar capacity in settings and KPIs", () => {
  it("settings: line 5 capacity is accepted like the other lines, null stays null, invalid values rejected", () => {
    expect(sanitizeSettings({ capacity: { lines: { 5: { shifts: 2, palletsPerShift: 12 } } } })).toMatchObject({ errors: [], settings: { capacity: { lines: { 5: { shifts: 2, palletsPerShift: 12 } } } } });
    expect(sanitizeSettings({ capacity: { lines: { 5: { palletsPerShift: null } } } }).settings.capacity.lines[5].palletsPerShift).toBeNull();
    expect(sanitizeSettings({ capacity: { lines: { 5: { palletsPerShift: 0 } } } }).errors).toHaveLength(1);
    expect(sanitizeSettings({ capacity: { lines: { 5: { palletsPerShift: -2 } } } }).errors).toHaveLength(1);
  });
  it("KPI utilisation: Hinkar shows pallets against its own capacity, and idle days when capacity is entered", () => {
    const w = sheet("652", [[3, "Hinkar Hummus 5kg", 0, MON(0), [200, 0, 0, 0, 0, 0, 0]]]);
    const q = { fromDate: "2026-12-21", toDate: "2026-12-27" };
    const withCap = computeKpis([w], { "3": { cartonCount: 100 } }, l5(4), q).utilisation;
    expect(withCap.byDate.filter((r) => r.line === 5)).toHaveLength(7);
    expect(withCap.byDate[0]).toMatchObject({ line: 5, pallets: 2, capacityPallets: 4, pct: 50 });
    expect(withCap.byLine["5"]).toEqual({ pallets: 2, capacityPallets: 28, pct: 7.1 });
    const none = computeKpis([w], { "3": { cartonCount: 100 } }, settings(), q).utilisation;
    expect(none.byDate).toEqual([{ date: "2026-12-21", line: 5, pallets: 2, capacityPallets: null, pct: null }]);
  });
});
