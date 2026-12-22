import { describe, expect, it } from "vitest";
import { adjustmentLabel, applyAdjustments } from "@/lib/adjustments";
import { forecastDemand, type DemandDay } from "@/lib/inventory";
import { computeInventory } from "@/lib/inventory-model";
import { planForDate, type Cell } from "@/lib/planning";
import type { Adjustment } from "@/lib/settings-types";

const days = (...orders: number[]): DemandDay[] => orders.map((o, i) => ({ date: `2026-12-${String(21 + i).padStart(2, "0")}`, orders: o, source: "confirmed" as const }));
const adj = (o: Partial<Adjustment>): Adjustment => ({ id: "a1", scope: { type: "product", id: "1" }, mode: "percent", value: 20, from: "2026-12-21", to: "2026-12-23", reason: "promotion", ...o });
const prod = { id: "1" };

describe("applyAdjustments", () => {
  it("percent: +20% on each day of the range", () => {
    const r = applyAdjustments(days(100, 100, 100, 100), [adj({})], prod, 1);
    expect(r.days.map((d) => d.orders)).toEqual([120, 120, 120, 100]);
    expect(r.applied).toEqual([{ adjustmentId: "a1", delta: 60, label: "+20% promotion" }]);
  });
  it("absolute: cartons per day over the range, can be negative, never below 0", () => {
    const r = applyAdjustments(days(100, 30, 100), [adj({ mode: "absolute", value: -50, reason: "holiday", to: "2026-12-22" })], prod, 1);
    expect(r.days.map((d) => d.orders)).toEqual([50, 0, 100]);
    expect(r.applied).toEqual([{ adjustmentId: "a1", delta: -80, label: "-50 cartons/day holiday" }]);
  });
  it("scope: a product adjustment only hits that product, a line adjustment every product on that line", () => {
    const line = adj({ scope: { type: "line", line: 2 }, value: 10 });
    expect(applyAdjustments(days(100), [line], prod, 1).days[0].orders).toBe(100); // product is on line 1
    expect(applyAdjustments(days(100), [line], prod, 2).days[0].orders).toBe(110);
    expect(applyAdjustments(days(100), [adj({ scope: { type: "product", id: "2" } })], prod, 1).applied).toEqual([]);
    expect(applyAdjustments(days(100), [line], prod, null).applied).toEqual([]);
  });
  it("several adjustments apply in order and each is reported; outside the range nothing changes", () => {
    const r = applyAdjustments(days(100, 100), [adj({ id: "a", value: 50, to: "2026-12-21" }), adj({ id: "b", mode: "absolute", value: 10, from: "2026-12-21", to: "2026-12-21", reason: "event" })], prod, 1);
    expect(r.days[0].orders).toBe(160); // 100 * 1.5 + 10
    expect(r.applied.map((a) => a.adjustmentId)).toEqual(["a", "b"]);
    expect(applyAdjustments(days(100), [adj({ from: "2027-01-01", to: "2027-01-02" })], prod, 1)).toMatchObject({ applied: [] });
  });
  it("marks adjusted days, keeps the input untouched, and removing the adjustment restores the forecast", () => {
    const input = days(100, 100);
    const r = applyAdjustments(input, [adj({})], prod, 1);
    expect(r.days[0]).toMatchObject({ adjusted: true });
    expect(input[0]).toEqual({ date: "2026-12-21", orders: 100, source: "confirmed" });
    expect(applyAdjustments(input, [], prod, 1).days).toEqual(input);
  });
  it("labels in sv and en", () => {
    expect(adjustmentLabel(adj({}), "sv")).toBe("+20% promotion");
    expect(adjustmentLabel(adj({ mode: "absolute", value: 30 }), "en")).toBe("+30 cartons/day promotion");
    expect(adjustmentLabel(adj({ mode: "absolute", value: 30 }), "sv")).toBe("+30 kartonger/dag promotion");
    expect(adjustmentLabel(adj({ value: -15, reason: "" }), "en")).toBe("-15%");
  });
  it("feeds forecastDemand", () => {
    const r = applyAdjustments(days(100, 100, 100), [adj({})], prod, 1);
    expect(forecastDemand(r.days, 2).total).toBe(240);
  });
});

describe("inventory AND plan use the adjusted forecast (one source)", () => {
  const rows: Cell[][] = [["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1", "Ordersum.", "Plan TIS", "K2"], [1, "Hummus A", 0, 0, 0, 100, 0, 0, 100]];
  const sheets = [{ name: "652", rows }];
  const adjustments = [adj({ to: "2026-12-22" })];
  it("same net requirement on both views, explanation mentions the adjustment", () => {
    const inv = computeInventory({ sheets, date: "2026-12-21", movements: [], params: {}, defaultCoverageDays: 2, horizonDays: 7, adjustments, lineFor: () => 1 }).items[0];
    expect(inv.forecast.total).toBe(240);
    expect(inv.netRequirement).toBe(240);
    expect(inv.adjustmentsApplied).toEqual([{ adjustmentId: "a1", delta: 40, label: "+20% promotion" }]);
    expect(inv.explanation).toContain("+20% promotion");
    const plan = planForDate(sheets, "2026-12-21", () => ({ line: 1 }), 1, "suggestion", { adjustments });
    const item = plan.lines[0].items[0];
    expect(item).toMatchObject({ netRequirement: 240, rounded: 240, adjustments: ["+20% promotion"] });
    expect(item.explanation).toContain("+20% promotion");
    expect(plan.adjustmentsApplied).toEqual([{ adjustmentId: "a1", productId: "1", label: "+20% promotion" }]);
    // removed: back to the plain forecast
    const without = planForDate(sheets, "2026-12-21", () => ({ line: 1 }), 1, "suggestion", {});
    expect(without.lines[0].items[0].netRequirement).toBe(200);
    expect(without.adjustmentsApplied ?? []).toEqual([]);
  });
  it("a line adjustment reaches products by their line", () => {
    const plan = planForDate(sheets, "2026-12-21", () => ({ line: 2 }), 1, "suggestion", { adjustments: [adj({ scope: { type: "line", line: 2 } })] });
    expect(plan.lines[1].items[0].netRequirement).toBe(240);
  });
});

describe("POST /api/inventory carries the settings (adjustments)", () => {
  it("the same adjustment changes the inventory item and 422s on invalid settings", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const dir = mkdtempSync(path.join(tmpdir(), "adj-inv-"));
    process.env.DB_FILE = path.join(dir, "t.db");
    process.env.ORDERS_FILE = path.join(process.cwd(), "data", "sample-orders.xlsx");
    try {
      const { POST } = await import("@/app/api/inventory/route");
      const post = (body: unknown) => POST(new Request("http://x/api/inventory", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
      const base = (await (await post({ date: "2026-12-22" })).json()) as { items: { id: string; forecast: { total: number } }[] };
      const id = base.items[0].id;
      const adjusted = (await (await post({ date: "2026-12-22", settings: { adjustments: [{ id: "a", scope: { type: "product", id }, mode: "percent", value: 100, from: "2026-12-22", to: "2026-12-23", reason: "x" }] } })).json()) as { items: { id: string; forecast: { total: number }; adjustmentsApplied: unknown[] }[] };
      const item = adjusted.items.find((i) => i.id === id)!;
      expect(item.forecast.total).toBeGreaterThanOrEqual(base.items[0].forecast.total);
      expect(item.adjustmentsApplied.length).toBeGreaterThan(0);
      expect((await post({ settings: { adjustments: [{ id: "" }] } })).status).toBe(422);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
