// QA edge cases for the parser and the inventory engine. Black-box: only public functions.
import { afterAll, describe, expect, it } from "vitest";
import { parseWeekSheet, type Cell } from "@/lib/planning";
import { computeInventory } from "@/lib/inventory-model";
import { deriveDefaults, roundToBatch, capByCapacity, netRequirement, forecastDemand, demandSeries, explain, EMPTY_PARAMS, type Movement, type ProductParams } from "@/lib/inventory";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Service tests use a throwaway database, never data/planner.db.
const tmp = mkdtempSync(path.join(tmpdir(), "qa-edge-"));
process.env.DB_FILE = path.join(tmp, "qa.db");
process.env.ORDERS_FILE = path.join(process.cwd(), "data", "sample-orders.xlsx"); // article numbers must exist in the workbook
const { createMovement, updateParams, isDate } = await import("@/lib/inventory-service");
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const P = (o: Partial<ProductParams>): ProductParams => ({ ...EMPTY_PARAMS, ...o });

// ---- helper: a full 7-day sheet. days = Mon..Sun [plan, orders]; customers per day = 1 ("K")
const DAYS = ["MÅN", "TIS", "ONS", "TOR", "FRE", "LÖR", "SÖN"];
function weekSheet(name: string, products: { id: number; name: string; inv: Cell; days: [number, number][] }[], opts: { satCustomers?: string[]; trailing?: string[] } = {}) {
  const header: Cell[] = ["Artikelnr", "Artikel"];
  const cols: ((p: (typeof products)[number]) => Cell[])[] = [];
  DAYS.forEach((d, i) => {
    const customers = i === 5 && opts.satCustomers ? opts.satCustomers : ["K"];
    header.push(i === 0 ? "Inv. Jeeves" : "Inv.", ...[]);
    // block: Ordersum. | Saldo | Plan <d> | customers...  (inv column only on Monday is enough for the parser)
    header.splice(header.length - 1, 1);
    if (i === 0) header.push("Inv. Jeeves");
    if (i < 5) header.push("Ordersum.");
    header.push("Saldo", `Plan ${d}`, ...customers);
    cols.push((p) => {
      const [plan, orders] = p.days[i];
      const split = customers.map((_, k) => (k === 0 ? orders : 0));
      return [...(i === 0 ? [p.inv] : []), ...(i < 5 ? [0] : []), 0, plan, ...split];
    });
  });
  if (opts.trailing) header.push(null, ...opts.trailing);
  const rows = products.map((p) => [p.id, p.name, ...cols.flatMap((c) => c(p)), ...(opts.trailing ? [null, ...opts.trailing.map(() => 99)] : [])]);
  return { name, rows: [header, ...rows] as Cell[][] };
}

describe("parser: Saturday/Sunday and trailing columns", () => {
  const prod = [{ id: 1, name: "A", inv: 10, days: [[0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [0, 7]] as [number, number][] }];
  it("reads Saturday and Sunday orders", () => {
    const r = parseWeekSheet("652", weekSheet("652", prod).rows);
    expect(r.products[0].days[6]?.orders).toBe(6);
    expect(r.products[0].days[0]?.orders).toBe(7);
    expect(r.products[0].days[5]?.orders).toBe(5);
  });
  it("ignores price/kg columns right of the last block", () => {
    const r = parseWeekSheet("652", weekSheet("652", prod, { trailing: ["Utpris", "kg/krt", "Total kg"] }).rows);
    expect(r.products[0].days[0]?.orders).toBe(7); // not 7 + 99*n
  });
  it("keeps a customer called Prisma (a real Nordic retailer) on Saturday", () => {
    const sheet = weekSheet("652", [{ ...prod[0] }], { satCustomers: ["ICA", "Prisma", "Coop"] });
    // put 10 cartons in each of the three Saturday customer columns
    const hdr = sheet.rows[0];
    const sat = hdr.findIndex((h) => h === "Plan LÖR");
    sheet.rows[1][sat + 1] = 10; sheet.rows[1][sat + 2] = 10; sheet.rows[1][sat + 3] = 10;
    expect(parseWeekSheet("652", sheet.rows).products[0].days[6]?.orders).toBe(30);
  });
  it("keeps a customer whose name starts with 'Kg', 'Inv', 'Sum' or 'Plan' on Saturday", () => {
    for (const name of ["Kgs Foods", "Invest AB", "Summit", "Planet Food"]) {
      const sheet = weekSheet("652", [{ ...prod[0] }], { satCustomers: ["ICA", name] });
      const sat = sheet.rows[0].findIndex((h) => h === "Plan LÖR");
      sheet.rows[1][sat + 1] = 0; sheet.rows[1][sat + 2] = 10;
      expect(parseWeekSheet("652", sheet.rows).products[0].days[6]?.orders, name).toBe(10);
    }
  });
  it("blank and typed 0 Inv. Jeeves are 'not counted' (0 is a filler: the stock carries over)", () => {
    const a = parseWeekSheet("652", weekSheet("652", [{ ...prod[0], inv: null }]).rows).products[0];
    const b = parseWeekSheet("652", weekSheet("652", [{ ...prod[0], inv: 0 }]).rows).products[0];
    expect(a.startStockCounted).toBe(false);
    expect(b.startStockCounted).toBe(false);
  });
});

describe("pure rules: edges", () => {
  it("batch rounding", () => {
    expect(roundToBatch(0, 144)).toBe(0);
    expect(roundToBatch(1, 144)).toBe(144);
    expect(roundToBatch(144, 144)).toBe(144);
    expect(roundToBatch(145, 144)).toBe(288);
    expect(roundToBatch(10.2, 1)).toBe(11);
    expect(roundToBatch(50, 0)).toBe(50);
  });
  it("capacity cap keeps whole batches", () => {
    expect(capByCapacity(576, 400, 144)).toBe(288);
    expect(capByCapacity(576, null, 144)).toBe(576);
    expect(capByCapacity(100, 50, 144)).toBe(50);
  });
  it("no demand and no stock gives nothing to produce", () => {
    expect(netRequirement(0, 0)).toBe(0);
    expect(roundToBatch(netRequirement(0, 0), 144)).toBe(0);
  });
  it("negative stock position raises the requirement", () => {
    expect(netRequirement(100, -50)).toBe(150);
  });
  it("forecast splits confirmed from estimated, coverage 0 is empty", () => {
    const s = demandSeries("2026-12-21", 4, (d) => (d < "2026-12-23" ? 10 : undefined), [0, 5, 5, 5, 5, 5, 5]);
    expect(forecastDemand(s, 4)).toMatchObject({ total: 30, confirmed: 20, estimated: 10 });
    expect(forecastDemand(s, 0).total).toBe(0);
  });
  it("derived batch size survives one odd historical quantity (pallet pattern 144 + one stray 150)", () => {
    const w = (plans: number[]) => ({ id: "1", name: "x", startStock: 0, startStockCounted: true, days: Object.fromEntries(plans.map((p, i) => [(i + 1) % 7, { plan: p, orders: 0 }])) });
    const d = deriveDefaults([w([288, 432, 576, 720, 144]), w([150, 144, 288])], 2);
    expect(d.batchSize).toBe(144); // gcd(144.., 150) = 6 would make rounding meaningless
  });
});

describe("engine: week boundary, weekend, delays", () => {
  const sunday = "2026-12-27";
  const mk = (name: string, orders: number[], inv: Cell = 0, plan = 0) =>
    weekSheet(name, [{ id: 1, name: "A", inv, days: orders.map((o, i) => [i === 0 ? plan : 0, o] as [number, number]) }]);
  const base = { movements: [] as Movement[], params: {}, defaultCoverageDays: 2, horizonDays: 3 };

  it("Sunday sees next Monday's orders on the next week's sheet (look-ahead across the boundary)", () => {
    const sheets = [mk("652", [0, 0, 0, 0, 0, 0, 10], 100), mk("701".replace("701", "653"), [200, 0, 0, 0, 0, 0, 0], null)];
    const r = computeInventory({ ...base, date: sunday, sheets });
    const i = r.items[0];
    expect(i.forecast.confirmed).toBe(210); // Sunday 10 + Monday 200
  });
  it("stock carries across the week boundary when next week's Inv. Jeeves is blank", () => {
    const sheets = [mk("652", [10, 10, 10, 10, 10, 10, 10], 100), mk("653", [0, 0, 0, 0, 0, 0, 0], null)];
    const r = computeInventory({ ...base, date: "2026-12-28", sheets });
    expect(r.items[0].onHand).toBe(100 - 70);
  });
  it("a count on next week's sheet does NOT reset the carried stock (the carry wins; a count_differs warning is made)", () => {
    const sheets = [mk("652", [10, 10, 10, 10, 10, 10, 10], 100), mk("653", [0, 0, 0, 0, 0, 0, 0], 500)];
    expect(computeInventory({ ...base, date: "2026-12-28", sheets }).items[0].onHand).toBe(30); // 100 - 70, not the 500 counted
  });
  it("Saturday orders are demand: on Friday with coverage 2 they are in the forecast", () => {
    const sheets = [mk("652", [0, 0, 0, 0, 5, 40, 0], 0)];
    const r = computeInventory({ ...base, date: "2026-12-25", sheets });
    expect(r.items[0].forecast.confirmed).toBe(45);
    expect(r.items[0].recommended).toBeGreaterThanOrEqual(45);
  });
  it("no stock + no demand: nothing to produce, status ok, no shortage date", () => {
    const r = computeInventory({ ...base, date: "2026-12-21", sheets: [mk("652", [0, 0, 0, 0, 0, 0, 0], 0)] });
    expect(r.items[0]).toMatchObject({ recommended: 0, netRequirement: 0, status: "ok", shortageDate: null });
  });
  it("delayed production: recorded production replaces the planner's Plan in the carry", () => {
    // Plan says 100 on Monday but only 40 were made. Tuesday's on-hand must reflect 40.
    const sheets = [mk("652", [10, 10, 10, 10, 10, 10, 10], 0, 100)];
    const planned = computeInventory({ ...base, date: "2026-12-22", sheets });
    const moves: Movement[] = [{ productId: "1", date: "2026-12-21", kind: "production", quantity: 40 }];
    const actual = computeInventory({ ...base, date: "2026-12-22", sheets, movements: moves });
    expect(actual.items[0].onHand).toBe(40 - 10);
    expect(planned.items[0].onHand).toBe(100 - 10); // nothing recorded: the planner's Plan counts as made (same rule as the plan view)
  });
  it("demand change: a larger order next day raises the recommendation by the same amount", () => {
    const small = computeInventory({ ...base, date: "2026-12-21", sheets: [mk("652", [10, 10, 0, 0, 0, 0, 0], 0)] }).items[0];
    const big = computeInventory({ ...base, date: "2026-12-21", sheets: [mk("652", [10, 60, 0, 0, 0, 0, 0], 0)] }).items[0];
    expect(big.recommended - small.recommended).toBe(50);
  });
  it("recommendation is a whole number of batches and covers the net requirement", () => {
    const r = computeInventory({ ...base, date: "2026-12-21", sheets: [mk("652", [100, 100, 0, 0, 0, 0, 0], 30)], params: { "1": P({ batchSize: 144 }) } });
    const i = r.items[0];
    expect(i.netRequirement).toBe(170);
    expect(i.recommended).toBe(288);
    expect(i.batches).toBe(2);
  });
  it("excess is detected above max level", () => {
    const r = computeInventory({ ...base, date: "2026-12-21", sheets: [mk("652", [1, 1, 1, 1, 1, 1, 1], 1000)], params: { "1": P({ maxLevel: 500 }) } });
    expect(r.items[0].status).toBe("excess");
  });
  it("shortage date is the first day stock goes below zero", () => {
    const r = computeInventory({ ...base, horizonDays: 7, date: "2026-12-21", sheets: [mk("652", [30, 30, 30, 30, 30, 30, 30], 70)] });
    expect(r.items[0].shortageDate).toBe("2026-12-23");
    expect(r.items[0].series.stock).toEqual([40, 10, -20, -50, -80, -110, -140]);
  });
  it("explanation numbers match the structured numbers", () => {
    const r = computeInventory({ ...base, date: "2026-12-21", sheets: [mk("652", [100, 100, 0, 0, 0, 0, 0], 30)], params: { "1": P({ batchSize: 144, safety: 20 }) } });
    const i = r.items[0];
    const nums = (i.explanation.match(/\d+(\.\d+)?/g) ?? []).map(Number);
    for (const n of [i.position, i.forecast.total, i.params.safety.value!, i.target, i.netRequirement, i.recommended, i.batches]) expect(nums, `${n} in "${i.explanation}"`).toContain(n);
  });
  it("explain() with nothing to produce says so and shows target", () => {
    expect(explain({ position: 500, onHand: 500, reserved: 0, incoming: 0, coverageDays: 2, forecast: 100, forecastConfirmed: 100, forecastEstimated: 0, safety: 10, target: 110, net: 0, recommended: 0, batchSize: 144, capped: false })).toMatch(/nothing to produce/);
  });
});

describe("service validation", () => {
  const ok = { productId: "100101", date: "2026-12-21", kind: "production", quantity: 5 };
  it("accepts a valid movement", async () => expect((await createMovement(ok)).status).toBe(201));
  it("rejects bad input", async () => {
    for (const bad of [
      { ...ok, quantity: -1 }, { ...ok, quantity: NaN }, { ...ok, quantity: "5" }, { ...ok, kind: "gift" }, { ...ok, date: "2026-02-30" },
      { ...ok, date: "21/12/2026" }, { ...ok, productId: "" }, { ...ok, productId: "a b" }, { ...ok, quantity: 1e12 }, null, [], "x",
    ]) expect((await createMovement(bad)).status, JSON.stringify(bad)).toBe(400);
  });
  it("allows a negative adjustment, not a negative count", async () => {
    expect((await createMovement({ ...ok, kind: "adjustment", quantity: -3 })).status).toBe(201);
    expect((await createMovement({ ...ok, kind: "count", quantity: -3 })).status).toBe(400);
  });
  it("isDate", () => { expect(isDate("2026-12-31")).toBe(true); expect(isDate("2026-13-01")).toBe(false); expect(isDate("2025-02-29")).toBe(false); });
  it("param validation: negative and zero coverage rejected", async () => {
    expect((await updateParams({ productId: "100102", safety: -1 })).status).toBe(400);
    expect((await updateParams({ productId: "100102", coverageDays: 0 })).status).toBe(400);
    expect((await updateParams({ productId: "100102", safety: null })).status).toBe(200); // null = back to assumed default
  });
  it("min level above max level is rejected", async () => {
    expect((await updateParams({ productId: "100102", minLevel: 500, maxLevel: 100 })).status).toBe(400);
  });
  it("fractional batch size / coverage days are rejected", async () => {
    expect((await updateParams({ productId: "100102", batchSize: 0.5 })).status).toBe(400);
    expect((await updateParams({ productId: "100102", coverageDays: 2.5 })).status).toBe(400);
  });
  it("min above the SAVED max is rejected too (partial update)", async () => {
    expect((await updateParams({ productId: "100103", maxLevel: 100 })).status).toBe(200);
    expect((await updateParams({ productId: "100103", minLevel: 500 })).status).toBe(400);
    expect((await updateParams({ productId: "100103", minLevel: 50 })).status).toBe(200);
  });
});
