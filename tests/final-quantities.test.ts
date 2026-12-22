// Final plan override: the planner's own quantity per date + product replaces the suggestion on the plan.
import { PDFArray, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { computeKpis } from "@/lib/kpi";
import { planPdf } from "@/lib/pdf";
import { explainPlanItem, type Cell } from "@/lib/planning";
import { planWithRegister } from "@/lib/plan-extras";
import { resolveInfo, type Register } from "@/lib/products";
import { sanitizeSettings } from "@/lib/settings-validation";
import { DEFAULT_SETTINGS, type AppSettings, type FinalQuantity } from "@/lib/settings-types";

const HEADER = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1", "Ordersum.", "Plan TIS", "K2"];
const P = (id: number, name: string, inv: number, tue: number): Cell[] => [id, name, inv, 0, 0, 0, 0, 0, tue];
const sheets = [{ name: "652", rows: [HEADER, P(1, "Hummus A 150gx6", 0, 80), P(2, "Hummus B 150gx6", 0, 60), P(3, "Hummus C 150gx6", 0, 50), P(4, "Hummus D 150gx6", 100, 10), P(5, "Hinkar 2,5 kg", 0, 30)] as Cell[][] }];
const register: Register = Object.fromEntries([1, 2, 3, 4].map((id) => [String(id), { name: `H${id}`, line: 1, group: "Small", cartonCount: 10, allergen: "Sesam" }]));
register["5"] = { name: "Hinkar", line: 5, cartonCount: 10, allergen: "Sesam" };
const infoFor = (p: { id: string; name: string }) => ({ ...resolveInfo(register, p.id, p.name), line: register[p.id]?.line });
const inventory = { cartonCounts: { "1": 10, "2": 10, "3": 10, "4": 10, "5": 10 } };
const D = "2026-12-22";
const cfg = (finalQuantities: FinalQuantity[], palletsPerShift: number | null = null): AppSettings => ({
  ...DEFAULT_SETTINGS,
  finalQuantities,
  capacity: { lines: { ...DEFAULT_SETTINGS.capacity.lines, 1: { shifts: 1, palletsPerShift, shiftOverrides: {} } } },
});
const run = (s: AppSettings) => planWithRegister(sheets, D, infoFor, 0, "suggestion", register, {}, inventory, s);
const item = (r: ReturnType<typeof run>, id: string) => r.lines.flatMap((l) => l.items).find((i) => i.id === id);
const fq = (productId: string, quantity: number, date = D): FinalQuantity => ({ date, productId, quantity });

describe("final plan override", () => {
  it("is applied: quantity, totals and the item fields follow; the suggestion is kept and never changed", () => {
    const base = run(cfg([]));
    const r = run(cfg([fq("1", 95)]));
    const a = item(r, "1")!;
    expect(item(base, "1")!.quantity).toBe(80);
    expect(item(base, "1")!.overridden).toBeUndefined();
    expect(a).toMatchObject({ quantity: 95, suggested: 80, finalQuantity: 95, overridden: true, difference: 15, finalPallets: 9.5 });
    expect(a.cartons).toBe(item(base, "1")!.cartons); // the engine's own numbers stay
    expect(r.totalCartons).toBe(base.totalCartons + 15);
    expect(item(r, "2")).toEqual(item(base, "2")); // untouched products are identical
  });
  it("explanation states the final quantity and the suggestion (sv and en)", () => {
    const a = item(run(cfg([fq("1", 70)])), "1")!;
    expect(explainPlanItem(a, 0, "en")).toContain("Planner's final quantity 70 (suggestion 80, -10).");
    expect(explainPlanItem(a, 0, "sv")).toContain("Planerarens slutliga mängd 70 (förslag 80, -10).");
  });
  it("only the given date is affected", () => {
    expect(item(run(cfg([fq("1", 95, "2026-12-23")])), "1")!.overridden).toBeUndefined();
  });
  it("capacity and shifts use the final quantity", () => {
    const s = (r: ReturnType<typeof run>) => r.shifts!.find((x) => x.line === 1)!;
    // suggestion: 80 + 60 + 50 = 19 pallets; final A = 120 -> 12 + 6 + 5 = 23 pallets on a 20-pallet shift
    expect(s(run(cfg([], 20))).over).toBe(false);
    const r = run(cfg([fq("1", 120)], 20));
    expect(s(r).usedPallets.day).toBe(23);
    expect(s(r)).toMatchObject({ over: true, overBy: 3 });
    // 0 = off the shift plan but still visible as overridden
    const z = run(cfg([fq("1", 0)], 20));
    expect(s(z).day.map((i) => i.id)).not.toContain("1");
    expect(s(z).usedPallets.day).toBe(11);
    expect(item(z, "1")).toMatchObject({ quantity: 0, suggested: 80, overridden: true, difference: -80 });
  });
  it("an override for a product that is not on the plan puts it on the plan (suggested 0); Hinkar can be overridden", () => {
    const r = run(cfg([fq("4", 20), fq("5", 50)]));
    expect(item(r, "4")).toMatchObject({ quantity: 20, suggested: 0, overridden: true });
    expect(item(r, "5")).toMatchObject({ quantity: 50, suggested: 30, overridden: true });
    expect(r.shifts!.find((x) => x.line === 5)!.day.map((i) => i.id)).toContain("5");
  });
  it("clearing the override restores the suggestion", () => {
    expect(item(run(cfg([fq("1", 95)])), "1")!.quantity).toBe(95);
    expect(item(run(cfg([])), "1")!.quantity).toBe(80);
    expect(item(run({ ...cfg([]), finalQuantities: undefined }), "1")!.quantity).toBe(80); // old settings without the field
  });
  it("export/import keeps it (JSON round trip through sanitizeSettings)", () => {
    const s = cfg([fq("1", 95), fq("2", 0)]);
    const back = sanitizeSettings(JSON.parse(JSON.stringify(s)));
    expect(back.errors).toEqual([]);
    expect(back.settings.finalQuantities).toEqual(s.finalQuantities);
    expect(sanitizeSettings({}).settings.finalQuantities).toEqual([]); // an old export without the field
  });
  it("PDF prints the FINAL quantity and marks the overridden row with the suggestion", async () => {
    const plan = (s: AppSettings) => ({ id: 0, createdAt: "2026-12-21T09:00:00.000Z", planDate: D, trigger: "manual" as const, status: "ok" as const, error: null, sourceLabel: "o.xlsx", sourceVersion: null, result: run(s) });
    const text = async (s: AppSettings) => {
      const doc = await PDFDocument.load(await planPdf(plan(s), "sv"));
      return doc.getPages().map((page) => {
        const c = page.node.lookup(PDFName.of("Contents"));
        const streams = c instanceof PDFArray ? c.asArray().map((x) => doc.context.lookup(x)) : [c];
        return streams.filter((x): x is PDFRawStream => x instanceof PDFRawStream).map((x) => Buffer.from(decodePDFRawStream(x).decode()).toString("latin1")).join("\n").split("\n")
          .flatMap((l) => (l.match(/<([0-9A-Fa-f]+)>\s*Tj/g) ?? []).map((m) => Buffer.from(m.replace(/<|>|\s*Tj/g, ""), "hex").toString("latin1"))).join(" | ");
      }).join("\n");
    };
    const plain = await text(cfg([]));
    const over = await text(cfg([fq("1", 95)]));
    expect(plain).not.toContain("förslag");
    expect(over).toContain("förslag: 80");
    expect(over).toContain("95");
  });
  it("KPI planned-vs-need uses the final quantity for that product-day", () => {
    const kp = (s: AppSettings) => computeKpis(sheets, register, s, { fromDate: D, toDate: D }, "en");
    const base = kp(cfg([])).plannedVsRequired;
    const over = kp(cfg([fq("1", 95)])).plannedVsRequired;
    const sum = (m: Record<string, { planned: number }>) => Object.values(m).reduce((t, e) => t + e.planned, 0);
    expect(sum(over.byLine) - sum(base.byLine)).toBe(95 - 0); // the workbook Plan cell of A on that day is 0
    expect(sum(over.byWeek)).toBe(sum(over.byLine));
  });
  describe("validation", () => {
    const bad = (finalQuantities: unknown) => sanitizeSettings({ finalQuantities }).errors;
    it("rejects negative, fractional, non-number, huge, bad date/product, duplicates and too many", () => {
      expect(bad([{ date: D, productId: "1", quantity: -1 }])).toEqual([{ path: "finalQuantities.0.quantity", code: "negative" }]);
      expect(bad([{ date: D, productId: "1", quantity: 1.5 }])).toEqual([{ path: "finalQuantities.0.quantity", code: "not_whole" }]);
      expect(bad([{ date: D, productId: "1", quantity: "5" }])).toEqual([{ path: "finalQuantities.0.quantity", code: "not_number" }]);
      expect(bad([{ date: D, productId: "1", quantity: 10_000_001 }])).toEqual([{ path: "finalQuantities.0.quantity", code: "range" }]);
      expect(bad([{ date: "2026-13-40", productId: "1", quantity: 1 }])).toEqual([{ path: "finalQuantities.0.date", code: "bad_date" }]);
      expect(bad([{ date: D, productId: "a b", quantity: 1 }])).toEqual([{ path: "finalQuantities.0.productId", code: "invalid" }]);
      expect(bad([fq("1", 1), fq("1", 2)])).toEqual([{ path: "finalQuantities.1", code: "duplicate" }]);
      expect(bad({})).toEqual([{ path: "finalQuantities", code: "invalid" }]);
      expect(bad(Array.from({ length: 5001 }, (_, i) => fq(String(i), 1)))).toEqual([{ path: "finalQuantities", code: "too_many" }]);
    });
    it("accepts 0 and a valid list", () => {
      expect(bad([fq("1", 0), fq("1", 5, "2026-12-23")])).toEqual([]);
    });
  });
});

describe("forecastConfirmed on plan items", () => {
  it("forecast = forecastConfirmed + forecastEstimated for every item", () => {
    const r = run(cfg([]));
    for (const i of r.lines.flatMap((l) => l.items)) {
      expect(typeof i.forecastConfirmed).toBe("number");
      expect(i.forecastConfirmed! + (i.forecastEstimated ?? 0)).toBeCloseTo(i.forecast ?? 0, 6);
    }
  });
});
