import { describe, expect, it } from "vitest";
import { buildOutlook } from "@/lib/outlook";
import type { Cell } from "@/lib/planning";
import { DEFAULT_SETTINGS } from "@/lib/settings-types";

const H: Cell[] = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1", "Ordersum.", "Plan TIS", "K2", "Ordersum.", "Plan ONS", "K3", "Ordersum.", "Plan TOR", "K4", "Ordersum.", "Plan FRE", "K5"];
const week = (name: string, inv: Cell, orders: (number | null)[]): { name: string; rows: Cell[][] } => ({
  name,
  rows: [H, [1, "Hummus A 275gx6", inv, 0, 0, orders[0] ?? null, 0, 0, orders[1] ?? null, 0, 0, orders[2] ?? null, 0, 0, orders[3] ?? null, 0, 0, orders[4] ?? null], [2, "Falafel B 2kgx2", 0, 0, 0, orders[0] ? 40 : null, 0, 0, null, 0, 0, null, 0, 0, null, 0, 0, null]] as Cell[][],
});
// weeks 649..652 (2026-12-01 .. 12-27): 100 a day; week 653 (Mon 2026-12-28): Mon and Tue confirmed 150, the rest of the week not filled in yet
const sheets = [week("649", 500, [100, 100, 100, 100, 100]), week("650", null, [100, 100, 100, 100, 100]), week("651", null, [100, 100, 100, 100, 100]), week("652", null, [100, 100, 100, 100, 100]), week("653", null, [150, 150, null, null, null])];
const register = { "1": { name: "Hummus A 275gx6", line: 1, cartonCount: 100, productionType: "stock" as const, buildDays: 2 }, "2": { name: "Falafel B 2kgx2", line: 2, cartonCount: 10 } };
const outlook = (extra: Record<string, unknown> = {}, lang: "en" | "sv" = "en") => buildOutlook({ sheets, date: "2026-12-21", lang, register, settings: { ...DEFAULT_SETTINGS, ...extra } });

describe("next week outlook", () => {
  const o = outlook();
  const a = o.lines.find((l) => l.line === 1)!.products.find((p) => p.id === "1")!;
  it("is the week after the plan date's week, with the weekly total prominent and the daily split noted", () => {
    expect(o.week).toEqual({ isoWeek: 53, monday: "2026-12-28" });
    expect(o.note).toContain("The weekly total is the figure to trust");
    expect(outlook({}, "sv").note).toContain("Veckototalen");
    expect(o.lines.map((l) => l.line)).toEqual([1, 2]);
  });
  it("demand = confirmed + estimated: confirmed days from the sheet, the rest the 4-week same-weekday average", () => {
    expect(a).toMatchObject({ weekDemand: 150 + 150 + 3 * 100, confirmed: 300, estimated: 300, adjustment: 0, productionType: "stock" });
    expect(o.lines.find((l) => l.line === 1)!.weekTotalDemand).toBe(a.weekDemand);
  });
  it("per day: demand, production and the end-of-day stock chain (end = previous end - demand + production)", () => {
    expect(a.days.map((d) => d.date)).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
    expect(a.days.map((d) => d.demand)).toEqual([150, 150, 100, 100, 100, 0, 0]);
    const first = a.days[0];
    expect(first.endStock).toBeGreaterThanOrEqual(0);
    for (let i = 1; i < a.days.length; i++) expect(a.days[i].endStock).toBe(a.days[i - 1].endStock - a.days[i].demand + a.days[i].production);
    expect(a.days.every((d) => d.production % 100 === 0)).toBe(true); // whole pallets
    expect(a.build).toBe(a.days.reduce((s, d) => s + d.production, 0));
    expect(a.days.filter((d) => d.date >= "2027-01-02").every((d) => d.production === 0)).toBe(true); // no production on the weekend
  });
  it("manual adjustments are applied and listed; the adjustment per product is the delta", () => {
    const adj = { id: "a1", scope: { type: "product" as const, id: "1" }, mode: "percent" as const, value: 10, from: "2026-12-28", to: "2027-01-03", reason: "promotion" };
    const p = outlook({ adjustments: [adj] }).lines.find((l) => l.line === 1)!.products.find((x) => x.id === "1")!;
    expect(p.weekDemand).toBeGreaterThan(a.weekDemand);
    expect(p.adjustment).toBe(p.weekDemand - a.weekDemand);
    expect(outlook({ adjustments: [adj] }).adjustmentsApplied.length).toBe(1);
  });
  it("a make-to-order product builds nothing for days without a confirmed order", () => {
    const order = buildOutlook({ sheets, date: "2026-12-21", register: { ...register, "1": { ...register["1"], productionType: "order" as const } }, settings: DEFAULT_SETTINGS });
    const p = order.lines.find((l) => l.line === 1)!.products.find((x) => x.id === "1")!;
    expect(p.productionType).toBe("order");
    expect(p.days.filter((d) => d.date > "2026-12-29").every((d) => d.production === 0)).toBe(true);
  });
});

describe("tryOutlookResponse", () => {
  it("returns { ok, value } or the refusals like the other engine calls; date defaults to today", async () => {
    const { tryOutlookResponse } = await import("@/lib/outlook");
    const ok = tryOutlookResponse({ sheets, date: "2026-12-21", register, settings: DEFAULT_SETTINGS, lang: "en" });
    expect(ok.ok).toBe(true);
    expect(tryOutlookResponse({ sheets, date: "nope", lang: "en" })).toEqual({ ok: false, status: 400, error: "invalid_date" });
    const bad = tryOutlookResponse({ sheets, date: "2026-12-21", settings: { finalQuantities: [{ date: "2026-12-21", productId: "1", quantity: -1 }] } });
    expect(bad).toMatchObject({ ok: false, status: 422 });
    expect(tryOutlookResponse({ sheets }).ok).toBe(true); // today
  });
});
