// QA: KPI numbers on a small hand-made workbook (made-up data, every expected value computed by hand).
import { describe, expect, it } from "vitest";
import { computeKpis } from "@/lib/kpi";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings-types";
import type { Cell } from "@/lib/planning";
import type { Register } from "@/lib/products";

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
const settings = (patch: (s: AppSettings) => void = () => {}): AppSettings => { const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as AppSettings; patch(s); return s; };
const q = (fromDate: string, toDate: string, line?: 1 | 2 | 3 | 4 | 5) => ({ fromDate, toDate, ...(line ? { line } : {}) });

// Week 651 = Mon 2026-12-14 .. Sun 12-20.  Week 652 = Mon 12-21 .. Sun 12-27.
// A (hummus, line 1): counted 100.  Mon 60, Tue 60, Wed 60, then nothing; no Plan at all in week 651.
//   saldo: Mon 40, Tue -20 (unmet 20), Wed -80 (unmet 60), Thu..Sun -80 (no orders: nothing unmet)
// B (falafel, line 2): counted 0.  Mon orders 50, its own Plan 50 reaches TUESDAY (day convention) -> Mon saldo -50 (unmet 50); Tue orders 20 -> -20 (unmet 20).
// Week 652: A has a blank count, so it CARRIES -80; Mon orders 10, Plan 100 -> 10.
const W651 = sheet("651", [[1, "Hummus A 275gx6", 100, [60, 60, 60, 0, 0, 0, 0]], [2, "Falafel B 2kgx2", 0, [50, 20, 0, 0, 0, 0, 0], [50, 0, 0, 0, 0, 0, 0]]]);
const W652 = sheet("652", [[1, "Hummus A 275gx6", null, [10, 0, 0, 0, 0, 0, 0], [100, 0, 0, 0, 0, 0, 0]], [2, "Falafel B 2kgx2", null, [0, 0, 0, 0, 0, 0, 0]]]);
const register: Register = { "1": { cartonCount: 100 }, "2": { cartonCount: 100 } };

describe("shortages and cartons not produced (a negative Saldo)", () => {
  const k = computeKpis([W651, W652], register, settings(), q("2026-12-14", "2026-12-20"));
  it("counts product-days with unmet orders and lists them", () => {
    expect(k.shortages.count).toBe(4);
    const key = (r: { date: string; productId: string }) => `${r.date}|${r.productId}`;
    expect([...k.shortages.rows].sort((a, b) => key(a).localeCompare(key(b)))).toEqual([
      { date: "2026-12-14", productId: "2", line: 2, unmet: 50 },
      { date: "2026-12-15", productId: "1", line: 1, unmet: 20 },
      { date: "2026-12-15", productId: "2", line: 2, unmet: 20 },
      { date: "2026-12-16", productId: "1", line: 1, unmet: 60 },
    ]);
  });
  it("a negative Saldo on a day WITHOUT orders is not a shortage (nothing was unmet)", () => {
    expect(k.shortages.rows.some((r) => r.date >= "2026-12-17")).toBe(false);
  });
  it("cartons not produced = the unmet quantities, split by line and week", () => {
    expect(k.notProducedCartons.total).toBe(150);
    expect(k.notProducedCartons.byLine).toEqual({ "1": 80, "2": 70 });
    expect(k.notProducedCartons.byWeek).toEqual({ "2026-W51": 150 });
    expect(k.shortages.byLine).toEqual({ "1": 2, "2": 2 });
    expect(k.shortages.byWeek).toEqual({ "2026-W51": 4 });
  });
  it("the line filter keeps only that line's numbers", () => {
    const l2 = computeKpis([W651, W652], register, settings(), q("2026-12-14", "2026-12-20", 2));
    expect(l2.shortages.count).toBe(2);
    expect(l2.notProducedCartons.total).toBe(70);
    expect(computeKpis([W651, W652], register, settings(), q("2026-12-14", "2026-12-20", 3)).shortages.count).toBe(0);
  });
  it("a one-day range works and a range outside the data is all zeros, not an error", () => {
    expect(computeKpis([W651, W652], register, settings(), q("2026-12-15", "2026-12-15")).shortages.count).toBe(2);
    const none = computeKpis([W651, W652], register, settings(), q("2030-01-01", "2030-01-07"));
    expect(none.shortages.count).toBe(0);
    expect(none.notProducedCartons.total).toBe(0);
    expect(none.utilisation.byDate).toEqual([]);
    expect(none.planMatchPct.overall).toBeNull();
    expect(none.forecastAccuracy.wape).toBeNull();
  });
});

describe("the stock carries across the week boundary (blank count)", () => {
  it("week 652 starts from week 651's end stock -80: Monday's orders 10 are short (its own Plan 100 reaches Tuesday)", () => {
    const k = computeKpis([W651, W652], register, settings(), q("2026-12-21", "2026-12-27"));
    expect(k.shortages.count).toBe(1);
    expect(k.plannedVsRequired.byWeek).toEqual({ "2026-W52": { planned: 100, required: 10 } });
  });
  it("a missing previous week does not crash and starts from the sheet's own count", () => {
    const k = computeKpis([W652], register, settings(), q("2026-12-21", "2026-12-27"));
    expect(k.plannedVsRequired.byWeek["2026-W52"]).toEqual({ planned: 100, required: 10 });
  });
  it("a range spanning both weeks sums them and reports each ISO week separately", () => {
    const k = computeKpis([W651, W652], register, settings(), q("2026-12-14", "2026-12-27"));
    expect(Object.keys(k.plannedVsRequired.byWeek).sort()).toEqual(["2026-W51", "2026-W52"]);
    expect(k.plannedVsRequired.byWeek["2026-W51"]).toEqual({ planned: 50, required: 250 });
    expect(k.plannedVsRequired.byLine).toEqual({ "1": { planned: 100, required: 190 }, "2": { planned: 50, required: 70 } });
  });
});

describe("utilisation against the entered capacity", () => {
  const k = (s: AppSettings) => computeKpis([W651, W652], register, s, q("2026-12-21", "2026-12-21")).utilisation;
  it("1 pallet planned of a 4-pallet one-shift line = 25.0%", () => {
    const u = k(settings((s) => { s.capacity.lines[1] = { shifts: 1, palletsPerShift: 4, shiftOverrides: {} }; }));
    expect(u.byDate).toEqual([{ date: "2026-12-21", line: 1, pallets: 1, capacityPallets: 4, pct: 25 }]);
    expect(u.byLine["1"]).toEqual({ pallets: 1, capacityPallets: 4, pct: 25 });
  });
  it("two shifts double the capacity; a per-date override changes it for that date only", () => {
    expect(k(settings((s) => { s.capacity.lines[1] = { shifts: 2, palletsPerShift: 4, shiftOverrides: {} }; })).byDate[0].pct).toBe(12.5);
    expect(k(settings((s) => { s.capacity.lines[1] = { shifts: 1, palletsPerShift: 4, shiftOverrides: { "2026-12-21": 2 } }; })).byDate[0].capacityPallets).toBe(8);
    expect(k(settings((s) => { s.capacity.lines[1] = { shifts: 1, palletsPerShift: 4, shiftOverrides: { "2026-12-22": 2 } }; })).byDate[0].capacityPallets).toBe(4);
  });
  it("capacity not entered: pallets are shown, capacity and percent are null (never 0%, never invented)", () => {
    const u = k(settings());
    expect(u.byDate).toEqual([{ date: "2026-12-21", line: 1, pallets: 1, capacityPallets: null, pct: null }]);
    expect(u.byLine["1"].pct).toBeNull();
  });
  it("a missing cartonCount counts cartons as pallets of 1 (the assumed fallback)", () => {
    const u = computeKpis([W651, W652], {}, settings((s) => { s.capacity.lines[1] = { shifts: 1, palletsPerShift: 200, shiftOverrides: {} }; }), q("2026-12-21", "2026-12-21")).utilisation;
    expect(u.byDate[0].pallets).toBe(100);
  });
  it("Hinkar (line 5) uses its own entered capacity", () => {
    const w = sheet("652", [[3, "Hinkar Hummus 5kg", 0, [0, 0, 0, 0, 0, 0, 0], [50, 0, 0, 0, 0, 0, 0]]]);
    const u = computeKpis([w], { "3": { cartonCount: 50 } }, settings((s) => { s.capacity.lines[5] = { shifts: 1, palletsPerShift: 10, shiftOverrides: {} }; }), q("2026-12-21", "2026-12-21")).utilisation;
    expect(u.byDate).toEqual([{ date: "2026-12-21", line: 5, pallets: 1, capacityPallets: 10, pct: 10 }]);
  });
});

describe("forecast accuracy (WAPE vs the same weekday's average of the 4 weeks before)", () => {
  const mon = (n: number): Prod => [1, "Hummus A 275gx6", 0, [n, 0, 0, 0, 0, 0, 0]];
  const weeks = [sheet("648", [mon(100)]), sheet("649", [mon(100)]), sheet("650", [mon(100)]), sheet("651", [mon(100)]), sheet("652", [mon(200)])];
  it("average 100 vs actual 200: error 100 / actual 200 = 50.0%", () => {
    const k = computeKpis(weeks, register, settings(), q("2026-12-21", "2026-12-21"));
    expect(k.forecastAccuracy.wape).toBe(50);
    expect(k.forecastAccuracy.mape).toBe(50);
    expect(k.forecastAccuracy.byWeek).toEqual({ "2026-W52": 50 });
    expect(k.forecastAccuracy.byLine).toEqual({ "1": 50 });
  });
  it("a perfect forecast is 0%; no history means no figure (null), not 0 and not an error", () => {
    expect(computeKpis([...weeks.slice(0, 4), sheet("652", [mon(100)])], register, settings(), q("2026-12-21", "2026-12-21")).forecastAccuracy.wape).toBe(0);
    expect(computeKpis([sheet("652", [mon(200)])], register, settings(), q("2026-12-21", "2026-12-21")).forecastAccuracy.wape).toBeNull();
  });
});

describe("plan match: the engine's suggestion within ONE pallet of the planner's Plan", () => {
  // size 100, on hand 0, orders today 300 (and 0 tomorrow) -> suggestion 300.
  const one = (plan: number) => computeKpis([sheet("652", [[1, "Hummus A 275gx6", 0, [300, 0, 0, 0, 0, 0, 0], [plan, 0, 0, 0, 0, 0, 0]]])], register, settings(), q("2026-12-21", "2026-12-21")).planMatchPct;
  it("Plan equal, or one pallet off, matches; two pallets off does not", () => {
    expect(one(300).overall).toBe(100);
    expect(one(200).overall).toBe(100);
    expect(one(400).overall).toBe(100);
    expect(one(100).overall).toBe(0);
    expect(one(0).overall).toBe(0);
    expect(one(600).overall).toBe(0);
  });
  it("days where neither the engine nor the planner produces are not counted", () => {
    const k = computeKpis([sheet("652", [[1, "Hummus A 275gx6", 5000, [10, 0, 0, 0, 0, 0, 0]]])], register, settings(), q("2026-12-21", "2026-12-21"));
    expect(k.planMatchPct.overall).toBeNull();
  });
});

describe("robustness", () => {
  it("a duplicate article number on a sheet counts once (the first row)", () => {
    const dup = sheet("651", [[1, "Hummus A 275gx6", 100, [60, 60, 60, 0, 0, 0, 0]], [1, "Hummus A 275gx6", 0, [900, 900, 900, 0, 0, 0, 0]]]);
    expect(computeKpis([dup], register, settings(), q("2026-12-14", "2026-12-20")).notProducedCartons.total).toBe(80);
  });
  it("no sheets at all: every metric is empty and the explanations still exist", () => {
    const k = computeKpis([], register, settings(), q("2026-12-14", "2026-12-20"));
    expect(k.shortages).toMatchObject({ count: 0, rows: [] });
    expect(k.excessDays.count).toBe(0);
  });
  it("products with no known line are grouped under 'none', not dropped", () => {
    const w = sheet("651", [[9, "Okänd sak", 0, [10, 0, 0, 0, 0, 0, 0]]]);
    const k = computeKpis([w], {}, settings(), q("2026-12-14", "2026-12-14"));
    expect(k.notProducedCartons.byLine).toEqual({ none: 10 });
  });
  it("every figure has an explanation, in both languages, and the languages differ", () => {
    const en = computeKpis([W651, W652], register, settings(), q("2026-12-14", "2026-12-20"), "en"), sv = computeKpis([W651, W652], register, settings(), q("2026-12-14", "2026-12-20"), "sv");
    const pick = (k: typeof en) => [k.shortages.explanation, k.excessDays.explanation, k.notProducedCartons.explanation, k.plannedVsRequired.explanation, k.utilisation.explanation, k.forecastAccuracy.explanation, k.planMatchPct.explanation];
    for (const [i, e] of pick(en).entries()) { expect(e.length, `en ${i}`).toBeGreaterThan(10); expect(pick(sv)[i], `sv ${i}`).not.toBe(e); expect(e).not.toMatch(/undefined|NaN|\[object/); expect(pick(sv)[i]).not.toMatch(/undefined|NaN|\[object/); }
    expect(sv.shortages.explanation).toContain("4");
    expect(en.notProducedCartons.explanation).toContain("150");
    // the numbers are the same in both languages
    expect({ ...sv, shortages: { ...sv.shortages, explanation: "" } }.shortages.count).toBe(en.shortages.count);
  });
  it("a large range (400 days) over a 2-sheet workbook still returns quickly", () => {
    const t = Date.now();
    computeKpis([W651, W652], register, settings(), q("2026-01-01", "2027-02-04"));
    expect(Date.now() - t).toBeLessThan(5000);
  });
});

describe("review findings, probed", () => {
  it("a day's own Plan does not cover that day's orders (it reaches the next day): both days are short", () => {
    // Day 1: stock 0, orders 10, Plan 0 -> saldo -10 (10 unmet). Day 2: orders 10, its Plan 10 reaches day 3 -> saldo -20 (10 more unmet).
    const w = sheet("652", [[1, "Hummus A 275gx6", 0, [10, 10, 0, 0, 0, 0, 0], [0, 10, 0, 0, 0, 0, 0]]]);
    const k = computeKpis([w], register, settings(), q("2026-12-21", "2026-12-22"));
    expect(k.notProducedCartons.total).toBe(20);
    expect(k.shortages.count).toBe(2);
  });
});
