import { describe, expect, it } from "vitest";
import { computeInventory } from "@/lib/inventory-model";
import type { Movement } from "@/lib/inventory";
import type { Cell } from "@/lib/planning";

// Week 52 of 2026 is 2026-12-21 (Mon) .. 12-27 (Sun); week 53 follows (sheet "653").
const HEADER = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1", "Ordersum.", "Plan TIS", "K2", "Ordersum.", "Plan ONS", "K3", "Ordersum.", "Plan TOR", "K4"];
//  index:        0          1          2             3            4           5     6            7           8     9            10          11    12           13          14
function sheet(name: string, products: { id: number; name: string; inv: Cell; plan?: number[]; orders: number[] }[]) {
  return {
    name,
    rows: [HEADER, ...products.map((p) => {
      const row: Cell[] = [p.id, p.name, p.inv, 0, p.plan?.[0] ?? 0, p.orders[0], 0, p.plan?.[1] ?? 0, p.orders[1], 0, p.plan?.[2] ?? 0, p.orders[2], 0, p.plan?.[3] ?? 0, p.orders[3]];
      return row;
    })],
  };
}

const A = { id: 1, name: "Hummus A", inv: 100, orders: [40, 40, 40, 40] };

describe("computeInventory", () => {
  const base = { date: "2026-12-21", movements: [] as Movement[], params: {}, defaultCoverageDays: 2, horizonDays: 4 };

  it("computes position, forecast, target, net and batch-rounded recommendation", () => {
    const r = computeInventory({ ...base, sheets: [sheet("652", [A])], params: { "1": { safety: 30, minLevel: null, maxLevel: null, batchSize: 50, leadTimeDays: null, capacity: null, coverageDays: null, reserve: null } } });
    const i = r.items[0];
    expect(i).toMatchObject({ id: "1", name: "Hummus A", onHand: 100, position: 100 });
    expect(i.forecast).toMatchObject({ total: 80, confirmed: 80, estimated: 0 }); // Mon + Tue
    expect(i).toMatchObject({ target: 110, netRequirement: 10, recommended: 50, batches: 1 });
    expect(i.params.safety).toMatchObject({ value: 30, assumed: false });
    expect(i.params.leadTimeDays).toMatchObject({ value: 0, assumed: true });
    expect(i.explanation).toContain("required 10 -> rounded to 50");
  });

  it("projects stock and finds the first shortage, the production date and status", () => {
    const r = computeInventory({ ...base, sheets: [sheet("652", [A])], params: { "1": { safety: null, minLevel: null, maxLevel: null, batchSize: null, leadTimeDays: 1, capacity: null, coverageDays: null, reserve: null } } });
    const i = r.items[0];
    expect(r.dates).toEqual(["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]);
    expect(i.series.stock).toEqual([60, 20, -20, -60]);
    expect(i.shortageDate).toBe("2026-12-23");
    expect(i.productionDate).toBe("2026-12-22"); // shortage - 1 day lead time
    expect(i.status).toBe("ok"); // target 80 < position 100 and production can wait until tomorrow
  });

  it("flags a shortage that must be tackled today", () => {
    const r = computeInventory({ ...base, sheets: [sheet("652", [{ ...A, inv: 10 }])] });
    expect(r.items[0]).toMatchObject({ status: "shortage", shortageDate: "2026-12-21", productionDate: "2026-12-21", netRequirement: 70 });
  });

  it("rolls on-hand forward with recorded production and counts", () => {
    const moves: Movement[] = [{ productId: "1", date: "2026-12-21", kind: "production", quantity: 60 }];
    const r = computeInventory({ ...base, date: "2026-12-22", movements: moves, sheets: [sheet("652", [A])] });
    expect(r.items[0].onHand).toBe(100 + 60 - 40); // Monday's production in, Monday's orders out
    const counted = computeInventory({ ...base, date: "2026-12-22", movements: [...moves, { productId: "1", date: "2026-12-22", kind: "count", quantity: 5 }], sheets: [sheet("652", [A])] });
    expect(counted.items[0].onHand).toBe(5);
  });

  it("counts future receipts as incoming", () => {
    const r = computeInventory({ ...base, movements: [{ productId: "1", date: "2026-12-22", kind: "receipt", quantity: 200 }], sheets: [sheet("652", [A])] });
    expect(r.items[0]).toMatchObject({ onHand: 100, incoming: 200, position: 300 });
  });

  it("estimates days that are not filled in from the same weekday in earlier weeks", () => {
    // Week 51 had 100 on Monday... week 52 has orders Mon/Tue only (Wed/Thu empty everywhere = not filled in)
    const prev = sheet("651", [{ id: 1, name: "Hummus A", inv: 0, orders: [100, 0, 90, 80] }]);
    const cur = sheet("652", [{ id: 1, name: "Hummus A", inv: 100, orders: [40, 40, 0, 0] }]);
    const r = computeInventory({ ...base, sheets: [prev, cur], defaultCoverageDays: 4 });
    expect(r.items[0].forecast.days.map((d) => [d.orders, d.source])).toEqual([[40, "confirmed"], [40, "confirmed"], [90, "history"], [80, "history"]]);
    expect(r.items[0].forecast).toMatchObject({ confirmed: 80, estimated: 170, total: 250 });
  });

  it("carries stock into a week with no count (using recorded production over the plan)", () => {
    const prev = sheet("651", [{ id: 1, name: "Hummus A", inv: 100, plan: [50, 0, 0, 0], orders: [10, 10, 10, 10] }]);
    const cur = sheet("652", [{ id: 1, name: "Hummus A", inv: null, orders: [40, 40, 40, 40] }]);
    // plan-based: 100 + 50 - 40 = 110
    expect(computeInventory({ ...base, sheets: [prev, cur] }).items[0].onHand).toBe(110);
    // production on Mon 12-14 really was 0: 100 - 40 = 60
    const made: Movement[] = [{ productId: "1", date: "2026-12-14", kind: "production", quantity: 0 }];
    expect(computeInventory({ ...base, movements: made, sheets: [prev, cur] }).items[0].onHand).toBe(60);
  });

  it("reports a missing week sheet instead of throwing", () => {
    const r = computeInventory({ ...base, sheets: [sheet("701", [A])] });
    expect(r.items).toEqual([]);
    expect(r.problems[0]).toContain("No week sheet");
  });

  it("flags excess above the max level and caps the recommendation by capacity", () => {
    const params = { "1": { safety: 0, minLevel: null, maxLevel: 120, batchSize: 50, leadTimeDays: null, capacity: 100, coverageDays: 4, reserve: null } };
    expect(computeInventory({ ...base, sheets: [sheet("652", [{ ...A, inv: 500 }])], params }).items[0]).toMatchObject({ status: "excess", recommended: 0 });
    const low = computeInventory({ ...base, sheets: [sheet("652", [{ ...A, inv: 0 }])], params }).items[0]; // needs 160 -> 200 -> capped 100
    expect(low).toMatchObject({ netRequirement: 160, recommended: 100 });
    expect(low.explanation).toContain("capped by capacity to 100");
  });
});

describe("QA review fixes", () => {
  const base = { date: "2026-12-21", movements: [] as Movement[], params: {}, defaultCoverageDays: 2, horizonDays: 14 };
  const A2 = { id: 1, name: "Hummus A", inv: 10, orders: [50, 50, 50, 0] };

  it("a far-off receipt does not hide a near-term shortage; it is added on its own date", () => {
    const far: Movement[] = [{ productId: "1", date: "2027-01-05", kind: "receipt", quantity: 1000 }];
    const i = computeInventory({ ...base, movements: far, sheets: [sheet("652", [A2])] }).items[0];
    expect(i).toMatchObject({ incoming: 0, position: 10, shortageDate: "2026-12-21", status: "shortage" });
  });
  it("a receipt inside the coverage window counts in the position and in the projection on its date", () => {
    const near: Movement[] = [{ productId: "1", date: "2026-12-22", kind: "receipt", quantity: 200 }];
    const i = computeInventory({ ...base, movements: near, sheets: [sheet("652", [A2])] }).items[0];
    expect(i).toMatchObject({ incoming: 200, position: 210 });
    expect(i.series.stock.slice(0, 3)).toEqual([-40, 110, 60]); // 10-50, +200-50, -50
  });
  it("the planner's Plan counts as made when nothing was recorded, so dashboard and plan view agree", () => {
    const s = sheet("652", [{ id: 1, name: "Hummus A", inv: 0, plan: [500, 500, 0, 0], orders: [10, 10, 10, 10] }]);
    expect(computeInventory({ ...base, date: "2026-12-23", sheets: [s] }).items[0].onHand).toBe(1000 - 20);
  });
  it("a set minimum level lifts the target", () => {
    const params = { "1": { safety: null, minLevel: 400, maxLevel: null, batchSize: null, leadTimeDays: null, capacity: null, coverageDays: null, reserve: null } };
    expect(computeInventory({ ...base, params, sheets: [sheet("652", [{ ...A2, inv: 100 }])] }).items[0]).toMatchObject({ target: 400, netRequirement: 300 });
  });
  it("batches never show a fraction when capacity cuts below one batch", () => {
    const params = { "1": { safety: 0, minLevel: null, maxLevel: null, batchSize: 144, leadTimeDays: null, capacity: 60, coverageDays: 2, reserve: null } };
    const i = computeInventory({ ...base, params, sheets: [sheet("652", [{ ...A2, inv: 0 }])] }).items[0];
    expect(i.recommended).toBe(60);
    expect(i.batches).toBe(1); // one pallet started, cut to 60 cartons by capacity: a whole number, and no "n x 144" text
    expect(i.explanation).not.toContain("x 144");
  });
});


describe("strategic reserve reduces availability (round 2)", () => {
  const base = { date: "2026-12-21", movements: [] as Movement[], params: {}, defaultCoverageDays: 1, horizonDays: 7 };
  const reserveParams = (reserve: number | null) => ({ "1": { safety: 0, minLevel: null, maxLevel: null, batchSize: null, leadTimeDays: null, capacity: null, coverageDays: 1, reserve } });

  it("worked example: reserve 1000, on hand 700, orders 4000 -> available -300, net requirement 4300", () => {
    const i = computeInventory({ ...base, params: reserveParams(1000), sheets: [sheet("652", [{ id: 1, name: "Hummus A", inv: 700, orders: [4000, 0, 0, 0] }])] }).items[0];
    expect(i).toMatchObject({ onHand: 700, reserve: 1000, reserved: 0, available: -300, position: -300, netRequirement: 4300, recommended: 4300 });
    expect(i.params.reserve).toMatchObject({ value: 1000, assumed: false });
    expect(i.explanation).toContain("reserve 1000");
    expect(i.explanationParts).toMatchObject({ reserve: 1000, available: -300, position: -300 });
    expect(i.series.stock[0]).toBe(-300 - 4000); // the projection starts from the available stock
    expect(i.status).toBe("shortage");
  });
  it("incoming adds to the available stock; no reserve set = 0 (assumed)", () => {
    const near: Movement[] = [{ productId: "1", date: "2026-12-21", kind: "receipt", quantity: 500 }];
    const i = computeInventory({ ...base, movements: near, params: reserveParams(200), sheets: [sheet("652", [{ id: 1, name: "Hummus A", inv: 300, orders: [100, 0, 0, 0] }])] }).items[0];
    expect(i).toMatchObject({ available: 100, incoming: 500, position: 600 });
    const none = computeInventory({ ...base, sheets: [sheet("652", [{ id: 1, name: "Hummus A", inv: 300, orders: [100, 0, 0, 0] }])] }).items[0];
    expect(none).toMatchObject({ reserve: 0, available: 300 });
    expect(none.params.reserve).toMatchObject({ value: 0, assumed: true });
  });
  it("totals: available = onHand - reserve - reserved", () => {
    const r = computeInventory({ ...base, params: reserveParams(1000), sheets: [sheet("652", [{ id: 1, name: "A", inv: 700, orders: [10, 0, 0, 0] }, { id: 2, name: "B", inv: 50, orders: [10, 0, 0, 0] }])] });
    expect(r.totals).toMatchObject({ onHand: 750, reserve: 1000, reserved: 0, available: -1000 + 750 - 0 });
    expect(r.totals.available).toBe(r.totals.onHand - r.totals.reserve - r.totals.reserved);
  });
});

describe("pallet rounding from the register's cartons per pallet (round 2)", () => {
  const base = { date: "2026-12-21", movements: [] as Movement[], defaultCoverageDays: 1, horizonDays: 7 };
  const params = (over: Record<string, unknown> = {}) => ({ "1": { safety: 0, minLevel: null, maxLevel: null, batchSize: null, leadTimeDays: null, capacity: null, coverageDays: 1, reserve: 1000, ...over } });
  const sheets = [sheet("652", [{ id: 1, name: "Hummus A", inv: 700, orders: [4000, 0, 0, 0] }])];

  it("rounds the requirement UP to whole pallets of cartonCount cartons: 4300 -> 4320 = 30 pallets x 144", () => {
    const i = computeInventory({ ...base, params: params(), sheets, cartonCounts: { "1": 144 } }).items[0];
    expect(i).toMatchObject({ netRequirement: 4300, recommended: 4320, batches: 30 });
    expect(i.params.batchSize).toEqual({ value: 144, assumed: false, source: "register" });
    expect(i.explanation).toContain("required 4300 -> rounded to 4320 = 30 pallets x 144");
    expect(i.explanationParts.batchSize).toBe(144);
  });
  it("an explicit batchSize in product_params wins over the register", () => {
    const i = computeInventory({ ...base, params: params({ batchSize: 100 }), sheets, cartonCounts: { "1": 144 } }).items[0];
    expect(i).toMatchObject({ recommended: 4300, batches: 43 });
    expect(i.params.batchSize).toEqual({ value: 100, assumed: false, source: "setting" });
  });
  it("no cartonCount: falls back to the data-derived batch size, flagged assumed", () => {
    for (const cc of [undefined, 0]) {
      const i = computeInventory({ ...base, params: params(), sheets, cartonCounts: cc === undefined ? {} : { "1": cc } }).items[0];
      expect(i.params.batchSize).toMatchObject({ assumed: true, source: "default" });
      expect(i.recommended).toBe(4300); // no history: batch 1
    }
  });
  it("capacity still caps in whole pallets", () => {
    const i = computeInventory({ ...base, params: params({ capacity: 1000 }), sheets, cartonCounts: { "1": 144 } }).items[0];
    expect(i.recommended).toBe(864); // 6 pallets
  });
});
