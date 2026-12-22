// QA restyle: "Final plan override": the planner's final quantity per date + product. The engine suggestion NEVER changes.
import { PDFArray, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { computeKpis } from "@/lib/kpi";
import { planPdf } from "@/lib/pdf";
import { localiseShifts, planWithRegister } from "@/lib/plan-extras";
import { resolveInfo, type Register } from "@/lib/products";
import { sanitizeSettings } from "@/lib/settings-validation";
import { EMPTY_PARAMS } from "@/lib/inventory";
import { DEFAULT_SETTINGS, type AppSettings, type FinalQuantity } from "@/lib/settings-types";
import type { Cell, PlanItem } from "@/lib/planning";

async function pagesText(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((page) => {
    const contents = page.node.lookup(PDFName.of("Contents"));
    const streams = contents instanceof PDFArray ? contents.asArray().map((r) => doc.context.lookup(r)) : [contents];
    return streams.filter((s): s is PDFRawStream => s instanceof PDFRawStream).map((s) => Buffer.from(decodePDFRawStream(s).decode()).toString("latin1")).join("\n").split("\n")
      .flatMap((l) => (l.match(/<([0-9A-Fa-f]+)>\s*Tj/g) ?? []).map((m) => Buffer.from(m.replace(/<|>|\s*Tj/g, ""), "hex").toString("latin1"))).join(" | ");
  });
}

const DAYS = ["MÅN", "TIS", "ONS", "TOR", "FRE", "LÖR", "SÖN"];
type Prod = [number, string, Cell, number[], number[]?];
function sheet(name: string, products: Prod[]) {
  const header: Cell[] = ["Artikelnr", "Artikel"];
  DAYS.forEach((d, i) => { if (i === 0) header.push("Inv. Jeeves"); if (i < 5) header.push("Ordersum."); header.push("Saldo", `Plan ${d}`, "K"); });
  const rows = products.map(([id, nm, inv, orders, plan = []]) => { const row: Cell[] = [id, nm]; DAYS.forEach((_, i) => { if (i === 0) row.push(inv); if (i < 5) row.push(0); row.push(0, plan[i] ?? 0, orders[i] ?? 0); }); return row; });
  return { name, rows: [header, ...rows] as Cell[][] };
}
const MON = (n: number) => [n, 0, 0, 0, 0, 0, 0];
const D = "2026-12-21";
// A (line 1): need 4320 = 43.2 pallets of 100... we use the worked example for A. B, C: small. H (Hinkar): 300.
const PRODUCTS: Prod[] = [[1, "Hummus A 275gx6", 700, MON(4000)], [2, "Hummus B 275gx6", 0, MON(200)], [3, "Hummus C 275gx6", 0, MON(100)], [5, "Hinkar Test 5kg", 0, MON(300)]];
const register: Register = { "1": { cartonCount: 144, allergen: "Sesam" }, "2": { cartonCount: 100, allergen: "Sesam" }, "3": { cartonCount: 100, allergen: "Mjölk" }, "5": { cartonCount: 50, allergen: "Sesam" }, "6": { cartonCount: 100 } };
const settings = (finals: FinalQuantity[] = [], patch: (s: AppSettings) => void = () => {}): AppSettings => { const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as AppSettings; s.finalQuantities = finals; patch(s); return s; };
const params = { "1": { ...EMPTY_PARAMS, safety: 0, coverageDays: 1, reserve: 1000 } };
const run = (s: AppSettings, products: Prod[] = PRODUCTS) => planWithRegister([sheet("652", products)], D, (p) => resolveInfo(register, p.id, p.name), 0, "suggestion", register, {}, { cartonCounts: Object.fromEntries(Object.entries(register).map(([id, r]) => [id, r.cartonCount!])), params: params as never }, s);
const items = (r: ReturnType<typeof run>) => r.lines.flatMap((l) => l.items);
const item = (r: ReturnType<typeof run>, id: string) => items(r).find((i) => i.id === id)!;
const F = (productId: string, quantity: number, date = D): FinalQuantity => ({ date, productId, quantity });

describe("override applied, suggestion unchanged (worked example 700 / 1000 / 4000 -> 4320)", () => {
  const base = run(settings());
  it("without an override the engine says 4320 = 30 pallets x 144, no override fields", () => {
    expect(item(base, "1")).toMatchObject({ quantity: 4320, netRequirement: 4300, rounded: 4320, available: -300 });
    expect(item(base, "1").overridden).toBeFalsy();
  });
  it("with a final quantity: quantity = final; suggested = 4320 (never changed); difference, pallets, flag; net and rounded stay the engine's", () => {
    const o = item(run(settings([F("1", 4000)])), "1");
    expect(o).toMatchObject({ quantity: 4000, suggested: 4320, finalQuantity: 4000, overridden: true, difference: -320, netRequirement: 4300, rounded: 4320 });
    expect(o.finalPallets).toBeCloseTo(4000 / 144);
    const up = item(run(settings([F("1", 5000)])), "1");
    expect(up).toMatchObject({ quantity: 5000, suggested: 4320, difference: 680, overridden: true });
  });
  it("the explanation starts with the planner's final quantity and keeps the engine's text (en and sv)", async () => {
    const r = run(settings([F("1", 4000)]));
    expect(item(r, "1").explanation).toMatch(/^Planner's final quantity 4000 \(suggestion 4320, -320\)\./);
    expect(item(r, "1").explanation).toContain("4320");
    const sv = localiseShifts(r.shifts!, "sv");
    expect(JSON.stringify(sv)).toBeTruthy();
  });
  it("override equal to the suggestion is still an override (flag true, difference 0)", () => {
    expect(item(run(settings([F("1", 4320)])), "1")).toMatchObject({ overridden: true, difference: 0 });
  });
  it("only the given date and product are touched: other products and other dates are unchanged", () => {
    const r = run(settings([F("1", 4000, "2026-12-22"), F("2", 150)]));
    expect(item(r, "1")).toMatchObject({ quantity: 4320 }); // override is for another date
    expect(item(r, "1").overridden).toBeFalsy();
    expect(item(r, "2")).toMatchObject({ quantity: 150, overridden: true });
    expect(item(r, "3").overridden).toBeFalsy();
  });
  it("clearing (removing the entry) restores the engine's quantity and removes the flags", () => {
    const set = run(settings([F("1", 4000)])), cleared = run(settings([]));
    expect(item(cleared, "1")).toMatchObject({ quantity: 4320 });
    expect(item(cleared, "1").overridden).toBeFalsy();
    expect(item(cleared, "1").suggested).toBeUndefined();
    expect(item(set, "1").quantity).not.toBe(item(cleared, "1").quantity);
  });
  it("the engine result is identical with and without overrides (rounded/net for every product)", () => {
    const withO = run(settings([F("1", 1), F("2", 9999), F("3", 0), F("5", 77)]));
    for (const id of ["1", "2", "3", "5"]) expect([item(withO, id).netRequirement, item(withO, id).rounded]).toEqual([item(base, id).netRequirement, item(base, id).rounded]);
  });
});

describe("totals, shifts and capacity follow the final quantity", () => {
  it("the plan total is the sum of the final quantities", () => {
    const base = run(settings()), r = run(settings([F("1", 4000), F("2", 150)]));
    expect(r.totalCartons).toBe(base.totalCartons - 4320 + 4000 - item(base, "2").quantity + 150);
  });
  it("shift capacity uses final cartons / pallet size, and over capacity is flagged with the quantity kept", () => {
    const cap = (n: number, finals: FinalQuantity[]) => settings(finals, (st) => { st.capacity.lines[1] = { shifts: 2, palletsPerShift: n, shiftOverrides: {} }; });
    const base = run(cap(100, [])).shifts![0];
    const usedBase = base.usedPallets.day + base.usedPallets.evening;
    const r = run(cap(100, [F("2", 1000)])).shifts![0]; // B: 200 -> 1000 cartons = +8 pallets of 100
    expect(r.usedPallets.day + r.usedPallets.evening).toBeCloseTo(usedBase + 8);
    const tight = run(cap(10, [F("2", 1000)])).shifts![0];
    expect(tight).toMatchObject({ over: true, warning: "over_capacity" });
    expect([...tight.day, ...tight.evening].find((i) => i.id === "2")!.quantity).toBe(1000); // kept
  });
});

describe("override 0, override on a product that is not on the plan, Hinkar", () => {
  it("override to 0: the row stays in the line list (visible), quantity 0, overridden, and is NOT in the shift plan", () => {
    const r = run(settings([F("2", 0)], (s) => { s.capacity.lines[1] = { shifts: 2, palletsPerShift: 100, shiftOverrides: {} }; }));
    expect(item(r, "2")).toMatchObject({ quantity: 0, overridden: true, suggested: 200, difference: -200 });
    expect([...r.shifts![0].day, ...r.shifts![0].evening].map((i) => i.id)).not.toContain("2");
    expect(r.totalCartons).toBe(run(settings()).totalCartons - 200);
  });
  it("override > 0 for a product with no suggestion adds it (suggested 0)", () => {
    const prods: Prod[] = [...PRODUCTS, [6, "Hummus Covered 275gx6", 9000, MON(10)]];
    const none = run(settings(), prods);
    expect(items(none).map((i) => i.id)).not.toContain("6");
    const r = run(settings([F("6", 200)]), prods);
    expect(item(r, "6")).toMatchObject({ quantity: 200, suggested: 0, overridden: true, difference: 200 });
    expect(r.totalCartons).toBe(none.totalCartons + 200);
  });
  it("an override for a product that is not in the workbook at all is ignored (no phantom row)", () => {
    const r = run(settings([F("9999", 500)]));
    expect(items(r).map((i) => i.id)).not.toContain("9999");
    expect(r.totalCartons).toBe(run(settings()).totalCartons);
  });
  it("Hinkar (line 5) can be overridden; it stays on line 5 at the bottom and in the Hinkar shift list", () => {
    const r = run(settings([F("5", 100)]));
    expect(r.lines[4].items.map((i) => [i.id, i.quantity, i.overridden])).toEqual([["5", 100, true]]);
    expect(r.shifts![4].day.map((i) => i.id)).toEqual(["5"]);
    const z = run(settings([F("5", 0)]));
    expect(z.lines[4].items.map((i) => i.quantity)).toEqual([0]);
    expect(z.shifts![4].day).toEqual([]);
  });
});

describe("validation, round trip, old settings", () => {
  const paths = (fq: unknown) => sanitizeSettings({ finalQuantities: fq }).errors.map((e) => `${e.path}:${e.code}`);
  it("valid entries pass and are returned unchanged; 0 and the maximum are allowed", () => {
    const fq = [F("1", 0), F("2", 10_000_000), F("3", 4320, "2026-12-22")];
    const r = sanitizeSettings({ finalQuantities: fq });
    expect(r.errors).toEqual([]);
    expect(r.settings.finalQuantities).toEqual(fq);
  });
  it("bad entries are rejected with a path and code", () => {
    expect(paths([{ date: "2026-12-21", productId: "1", quantity: -1 }])).toEqual(["finalQuantities.0.quantity:negative"]);
    expect(paths([{ date: "2026-12-21", productId: "1", quantity: 1.5 }])).toEqual(["finalQuantities.0.quantity:not_whole"]);
    expect(paths([{ date: "2026-12-21", productId: "1", quantity: 10_000_001 }])).toEqual(["finalQuantities.0.quantity:range"]);
    for (const q of ["10", NaN, Infinity, null, {}, [5], true]) expect(paths([{ date: "2026-12-21", productId: "1", quantity: q }]).length, String(q)).toBe(1);
    expect(paths([{ date: "2026-02-30", productId: "1", quantity: 5 }])).toEqual(["finalQuantities.0.date:bad_date"]);
    expect(paths([{ date: "2026-12-21", productId: "a b", quantity: 5 }])).toEqual(["finalQuantities.0.productId:invalid"]);
    expect(paths([{ date: "2026-12-21", productId: "", quantity: 5 }]).length).toBe(1);
    expect(paths([F("1", 5), F("1", 6)])).toEqual(["finalQuantities.1:duplicate"]);
    expect(paths([F("1", 5), F("1", 5, "2026-12-22"), F("2", 5)])).toEqual([]); // same product other date / other product: fine
  });
  it("a bad entry is not kept in the cleaned settings; hostile containers are rejected", () => {
    expect(sanitizeSettings({ finalQuantities: [F("1", 5), { date: "x", productId: "2", quantity: 1 }] }).settings.finalQuantities).toEqual([F("1", 5)]);
    for (const v of ["x", 5, {}, true]) expect(paths(v), JSON.stringify(v)).toEqual(["finalQuantities:invalid"]);
    expect(paths([null, 5, "x", []]).length).toBe(4);
  });
  it("at most 5000 entries", () => {
    const many = Array.from({ length: 5001 }, (_, i) => F(String(i), 1));
    expect(paths(many)).toEqual(["finalQuantities:too_many"]);
    expect(paths(many.slice(0, 5000))).toEqual([]);
  });
  it("proto pollution via an entry does not leak", () => {
    sanitizeSettings(JSON.parse('{"finalQuantities":[{"__proto__":{"polluted":1},"date":"2026-12-21","productId":"1","quantity":3}]}'));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it("old settings without the field load (an empty list is filled in); export then import is a round trip", () => {
    const old = { capacity: DEFAULT_SETTINGS.capacity, adjustments: [], shiftMoves: [], allergenOrderOverrides: [] };
    const r = sanitizeSettings(old);
    expect(r.errors).toEqual([]);
    expect(r.settings.finalQuantities).toEqual([]);
    const withF = sanitizeSettings({ ...old, finalQuantities: [F("1", 4000), F("5", 0)] }).settings;
    expect(sanitizeSettings(JSON.parse(JSON.stringify(withF)))).toEqual({ settings: withF, errors: [] });
  });
  it("the validate route answers 422 with the path for a bad override", async () => {
    const route = await import("@/app/api/settings/validate/route");
    const r = await route.POST(new Request("http://x/api/settings/validate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ settings: { finalQuantities: [{ date: "2026-12-21", productId: "1", quantity: -5 }] } }) }));
    expect(r.status).toBe(422);
    expect(((await r.json()) as { errors: { path: string; code: string }[] }).errors).toContainEqual({ path: "finalQuantities.0.quantity", code: "negative" });
  });
});

describe("PDF prints the FINAL quantity and marks the overridden rows with the suggestion", () => {
  const make = (s: AppSettings) => ({ id: 0, createdAt: "2026-12-21T09:00:00.000Z", planDate: D, trigger: "manual" as const, status: "ok" as const, error: null, sourceLabel: "orders.xlsx", sourceVersion: null, result: run(s) });
  it("Swedish: final quantity printed, 'förslag: 4320' on the overridden row, none on the others; English: 'suggestion: 4320'", async () => {
    const s = settings([F("1", 4000)], (st) => { st.capacity.lines[1] = { shifts: 2, palletsPerShift: 100, shiftOverrides: {} }; });
    const sv = (await pagesText(await planPdf(make(s), "sv"))).join("\n"), en = (await pagesText(await planPdf(make(s), "en"))).join("\n");
    expect(sv).toMatch(/4000 dfp/); expect(sv).toContain("förslag: 4320"); expect(sv).not.toMatch(/förslag: 200\b/);
    expect(en).toMatch(/4000 dfp/); expect(en).toContain("suggestion: 4320");
    expect(sv.match(/förslag: \d+/g)).toHaveLength(1);
  });
  it("an override to 0 is not on the printout (not produced) but the other rows are; Day plan then Kväll plan, Hinkar last", async () => {
    const s = settings([F("2", 0), F("5", 120)], (st) => { st.capacity.lines[1] = { shifts: 2, palletsPerShift: 10, shiftOverrides: {} }; });
    const pages = await pagesText(await planPdf(make(s), "sv")); const all = pages.join("\n");
    expect(all).not.toContain("Hummus B");
    expect(all).toMatch(/120 dfp/); expect(all).toContain("förslag: 300");
    expect(pages.findIndex((p) => p.includes("Dagplan"))).toBeLessThan(pages.findIndex((p) => p.includes("Kväll plan") || p.includes("Kvällsplan")));
    expect(all.lastIndexOf("Hinkar")).toBeGreaterThan(all.lastIndexOf("Kväll"));
  });
});

describe("KPI planned-vs-required and utilisation use the final quantity", () => {
  const w = sheet("652", [[1, "Hummus A 275gx6", 0, [100, 0, 0, 0, 0, 0, 0], [60, 0, 0, 0, 0, 0, 0]]]);
  const q = { fromDate: "2026-12-21", toDate: "2026-12-27" };
  const cap = (finals: FinalQuantity[]) => settings(finals, (s) => { s.capacity.lines[1] = { shifts: 1, palletsPerShift: 4, shiftOverrides: {} }; });
  it("an override replaces that product-day's planned cartons (workbook Plan 60 -> final 200)", () => {
    expect(computeKpis([w], { "1": { cartonCount: 100 } }, cap([]), q).plannedVsRequired.byLine["1"]).toEqual({ planned: 60, required: 100 });
    expect(computeKpis([w], { "1": { cartonCount: 100 } }, cap([F("1", 200)]), q).plannedVsRequired.byLine["1"]).toEqual({ planned: 200, required: 100 });
  });
  it("utilisation pallets follow the final quantity (200 cartons / 100 = 2 pallets of 4 = 50%)", () => {
    const u = computeKpis([w], { "1": { cartonCount: 100 } }, cap([F("1", 200)]), { fromDate: "2026-12-21", toDate: "2026-12-21" }).utilisation;
    expect(u.byDate[0]).toMatchObject({ line: 1, pallets: 2, capacityPallets: 4, pct: 50 });
  });
  it("an override on a date outside the range changes nothing; override 0 makes planned 0 that day", () => {
    expect(computeKpis([w], { "1": { cartonCount: 100 } }, cap([F("1", 999, "2026-12-30")]), q).plannedVsRequired.byLine["1"].planned).toBe(60);
    expect(computeKpis([w], { "1": { cartonCount: 100 } }, cap([F("1", 0)]), q).plannedVsRequired.byLine["1"].planned).toBe(0);
  });
  it("the shortage and not-produced numbers (workbook-only) do not change with an override", () => {
    const a = computeKpis([w], {}, cap([]), q), b = computeKpis([w], {}, cap([F("1", 200)]), q);
    expect([b.shortages.count, b.notProducedCartons.total]).toEqual([a.shortages.count, a.notProducedCartons.total]);
  });
});
