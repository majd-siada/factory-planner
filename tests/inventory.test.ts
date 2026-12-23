import { describe, expect, it } from "vitest";
import {
  capByCapacity, deriveDefaults, demandSeries, explain, firstExcessDate, firstShortageDate, forecastDemand, netRequirement, nextCycleDate,
  palletSize, percentile, productionDate, projectEndStock, projectStartStock, resolveParams, roundToBatch, rollOnHand, stockPosition, targetInventory,
  targetSeries, weekdayAverages, EMPTY_PARAMS, type Movement,
} from "@/lib/inventory";
import type { ProductWeek } from "@/lib/planning";

describe("stockPosition", () => {
  it("is on hand - reserved + incoming", () => {
    expect(stockPosition(120, 20, 50)).toEqual({ onHand: 120, reserved: 20, reserve: 0, available: 100, incoming: 50, position: 150 });
    expect(stockPosition(120)).toMatchObject({ position: 120, available: 120 });
  });
  it("the strategic reserve always reduces what is available (it can go negative)", () => {
    expect(stockPosition(700, 0, 0, 1000)).toEqual({ onHand: 700, reserved: 0, reserve: 1000, available: -300, incoming: 0, position: -300 });
    expect(stockPosition(700, 100, 50, 200)).toMatchObject({ available: 400, position: 450 });
  });
});

describe("rollOnHand", () => {
  const orders = (d: string) => ({ "2026-12-21": 30, "2026-12-22": 40 })[d] ?? 0;
  const mv = (date: string, kind: Movement["kind"], quantity: number): Movement => ({ productId: "1", date, kind, quantity });

  it("rolls the workbook count forward: production in, confirmed orders out", () => {
    const stock = rollOnHand({ asOf: "2026-12-23", baseline: { date: "2026-12-21", quantity: 100 }, movements: [mv("2026-12-21", "production", 50)], dailyOrders: orders });
    expect(stock).toBe(100 + 50 - 30 - 40);
  });
  it("a recorded count resets the stock; the latest count wins", () => {
    const movements = [mv("2026-12-21", "production", 999), mv("2026-12-22", "count", 200)];
    expect(rollOnHand({ asOf: "2026-12-23", baseline: { date: "2026-12-21", quantity: 100 }, movements, dailyOrders: orders })).toBe(200 - 40);
    expect(rollOnHand({ asOf: "2026-12-22", baseline: { date: "2026-12-21", quantity: 100 }, movements, dailyOrders: orders })).toBe(200); // count at start of its day
  });
  it("recorded shipments replace the orders for that day; adjustments and receipts add", () => {
    const movements = [mv("2026-12-21", "shipment", 10), mv("2026-12-22", "receipt", 5), mv("2026-12-22", "adjustment", -2)];
    expect(rollOnHand({ asOf: "2026-12-23", baseline: { date: "2026-12-21", quantity: 100 }, movements, dailyOrders: orders })).toBe(100 - 10 + 5 - 2 - 40);
  });
  it("stays fast with a very old count (it walks day by day)", () => {
    const t = Date.now();
    rollOnHand({ asOf: "2026-12-21", movements: [{ productId: "1", date: "1990-01-01", kind: "count", quantity: 5 }, mv("2026-12-20", "production", 1)], dailyOrders: () => 0 });
    expect(Date.now() - t).toBeLessThan(500);
  });
  it("ignores movements on or after the as-of date and is 0 without any count", () => {
    expect(rollOnHand({ asOf: "2026-12-21", baseline: { date: "2026-12-21", quantity: 100 }, movements: [mv("2026-12-21", "production", 50)], dailyOrders: orders })).toBe(100);
    expect(rollOnHand({ asOf: "2026-12-21", movements: [], dailyOrders: orders })).toBe(0);
    expect(rollOnHand({ asOf: "2026-12-20", baseline: { date: "2026-12-21", quantity: 100 }, movements: [], dailyOrders: orders })).toBe(0); // count is in the future
  });
});

describe("forecastDemand", () => {
  const avg = [5, 10, 20, 20, 20, 20, 8]; // Sun..Sat
  const filled = (d: string) => ({ "2026-12-21": 100, "2026-12-22": 50 })[d];
  const series = demandSeries("2026-12-21", 4, filled, avg); // Mon Tue Wed Thu

  it("uses confirmed orders first, then the same weekday's history average", () => {
    expect(series.map((d) => [d.orders, d.source])).toEqual([[100, "confirmed"], [50, "confirmed"], [20, "history"], [20, "history"]]);
  });
  it("adds up the coverage period", () => {
    expect(forecastDemand(series, 2)).toMatchObject({ total: 150, confirmed: 150, estimated: 0 });
    expect(forecastDemand(series, 3)).toMatchObject({ total: 170, confirmed: 150, estimated: 20 });
    expect(forecastDemand(series, 0).total).toBe(0);
  });
});

describe("target, net requirement, batches", () => {
  it("target = forecast + safety", () => expect(targetInventory(480, 90)).toBe(570));
  it("net = max(0, target - position)", () => {
    expect(netRequirement(570, 120)).toBe(450);
    expect(netRequirement(570, 900)).toBe(0);
    expect(netRequirement(100.2, 0)).toBe(101);
  });
  it.each([[450, 144, 576], [432, 144, 432], [433, 144, 576], [0, 144, 0], [-5, 144, 0], [7, 1, 7], [7, undefined, 7]])("roundToBatch(%j, %j) = %j", (q, b, out) => {
    expect(roundToBatch(q, b)).toBe(out);
  });
  it("caps by capacity in whole batches", () => {
    expect(capByCapacity(720, 500, 144)).toBe(432);
    expect(capByCapacity(720, null, 144)).toBe(720);
    expect(capByCapacity(100, 500, 144)).toBe(100);
    expect(capByCapacity(720, 100, 144)).toBe(100); // less than one batch: the capacity itself
  });
});

describe("projection", () => {
  const dates = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"];
  const demand = [40, 40, 40, 40];
  it("start and end of day stock, with and without planned production", () => {
    expect(projectStartStock(100, demand)).toEqual([100, 60, 20, -20]);
    expect(projectEndStock(100, demand)).toEqual([60, 20, -20, -60]);
    expect(projectEndStock(100, demand, [0, 100, 0, 0])).toEqual([60, 20, 80, 40]); // the 100 made on day 2 reaches day 3: day 2 ends at 20 (the day convention), day 3 at 80
  });
  it("finds the first shortage and excess", () => {
    expect(firstShortageDate(dates, projectEndStock(100, demand))).toBe("2026-12-23");
    expect(firstShortageDate(dates, projectEndStock(1000, demand))).toBeNull();
    expect(firstExcessDate(dates, projectEndStock(1000, demand), 500)).toBe("2026-12-21");
    expect(firstExcessDate(dates, [1], null)).toBeNull();
  });
  it("production date = shortage - lead time, never before today", () => {
    expect(productionDate("2026-12-23", 1, "2026-12-21")).toBe("2026-12-22");
    expect(productionDate("2026-12-23", 5, "2026-12-21")).toBe("2026-12-21");
    expect(productionDate(null, 1, "2026-12-21")).toBeNull();
  });
  it("target series and the next production cycle", () => {
    const targets = targetSeries(demand, 2, 10);
    expect(targets).toEqual([90, 90, 90, 50]);
    // after making 100 on top of 100: starts 200, 160, 120, 80 -> first below target (90) is day 4? 80 < 50 no; 120 > 90 ...
    expect(nextCycleDate(dates, 100, 100, demand, targets)).toBeNull();
    expect(nextCycleDate(dates, 100, 0, demand, targets)).toBe("2026-12-22"); // 60 < 90
  });
});

describe("percentile and weekday averages", () => {
  it("interpolates", () => {
    expect(percentile([], 0.5)).toBeNull();
    expect(percentile([1, 2, 3, 4], 0.25)).toBe(1.75);
    expect(percentile([5], 0.75)).toBe(5);
  });
  const week = (mon: number, sun?: number): ProductWeek => ({ id: "1", name: "A", startStock: 0, startStockCounted: true, days: { 1: { plan: 0, orders: mon }, ...(sun === undefined ? {} : { 0: { plan: 0, orders: sun } }) } });
  it("averages the last K weeks per weekday", () => {
    const weeks = [week(1000), week(10, 4), week(30, 8)];
    expect(weekdayAverages(weeks, 2)).toEqual([6, 20, 0, 0, 0, 0, 0]);
    expect(weekdayAverages([], 4)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });
});

describe("palletSize", () => {
  it("ignores a stray quantity", () => {
    expect(palletSize([288, 432, 576, 720, 144, 150])).toBe(144);
    expect(palletSize([288, 432, 576])).toBe(144);
    expect(palletSize([7, 11, 13])).toBe(1);
    expect(palletSize([162, 162, 324])).toBe(162);
  });
});

describe("deriveDefaults", () => {
  const mk = (plans: number[], orders: number[], start = 0): ProductWeek => ({
    id: "1", name: "A", startStock: start, startStockCounted: true,
    days: Object.fromEntries(plans.map((p, i) => [i + 1, { plan: p, orders: orders[i] }])),
  });

  it("finds the pallet pattern, and unset parameters are flagged assumed", () => {
    const weeks = [mk([288, 0, 432, 144, 576], [100, 100, 100, 100, 100]), mk([720, 0, 0, 288, 0], [100, 100, 100, 100, 100])];
    const d = deriveDefaults(weeks, 2);
    expect(d.batchSize).toBe(144);
    expect(d.coverageDays).toBe(2);
    expect(d.leadTimeDays).toBe(0);
    expect(d.capacity).toBeNull();
    expect(d.maxLevel).toBeGreaterThan(0);

    const r = resolveParams({ ...EMPTY_PARAMS, batchSize: 100, safety: 0 }, d);
    expect(r.batchSize).toMatchObject({ value: 100, assumed: false });
    expect(r.safety).toMatchObject({ value: 0, assumed: false }); // an explicit 0 is a setting, not "unset"
    expect(r.leadTimeDays).toMatchObject({ value: 0, assumed: true });
    expect(r.maxLevel.assumed).toBe(true);
  });

  it("falls back to no batching and no safety stock with too little history", () => {
    expect(deriveDefaults([], 2)).toEqual({ safety: 0, minLevel: 0, maxLevel: null, batchSize: 1, leadTimeDays: 0, capacity: null, coverageDays: 2, reserve: 0 });
    expect(deriveDefaults([mk([288, 0, 0, 0, 0], [10, 10, 10, 10, 10])], 2).batchSize).toBe(1);
  });

  it("safety = observed buffer: P25(end stock / next-day orders) - 1, times average daily orders", () => {
    // 10 production days in a row, each leaving 2x the next day's orders (orders 100): P25 ratio = 2 -> safety 1 x 100
    const plans = [200, 200, 200, 200, 200];
    const w1 = mk(plans, [100, 100, 100, 100, 100], 0);
    const d = deriveDefaults([w1, { ...w1, startStockCounted: false }], 2);
    expect(d.safety).toBeGreaterThan(0);
    expect(d.minLevel).toBe(d.safety);
  });
});

describe("explain", () => {
  const base = { position: 120, onHand: 120, reserved: 0, incoming: 0, coverageDays: 2, forecast: 480, forecastConfirmed: 480, forecastEstimated: 0, safety: 90, target: 570, net: 450, recommended: 576, batchSize: 144, capped: false };
  it("states the numbers behind a recommendation", () => {
    expect(explain(base)).toBe("Stock 120; orders next 2 days 480; safety 90; target 570; required 450 -> rounded to 576 = 4 pallets x 144.");
  });
  it("speaks Swedish too", () => {
    expect(explain(base, "sv")).toBe("Lager 120; order kommande 2 dagar 480; säkerhetslager 90; mål 570; behov 450 -> avrundat till 576 = 4 pallar x 144.");
    expect(explain({ ...base, net: 0, recommended: 0 }, "sv")).toContain("inget att producera");
  });
  it("shows the reserve in the stock line, in both languages", () => {
    const withReserve = { ...base, position: -300, onHand: 700, reserve: 1000, available: -300, net: 4300, recommended: 4300, batchSize: 1, forecast: 4000, forecastConfirmed: 4000, safety: 0, target: 4000 };
    expect(explain(withReserve)).toBe("Stock -300 (on hand 700, reserve 1000, reserved 0, incoming 0); orders next 2 days 4000; safety 0; target 4000; required 4300.");
    expect(explain(withReserve, "sv")).toContain("i lager 700, reserv 1000, reserverat 0, inkommande 0");
  });
  it("says why nothing is needed", () => {
    expect(explain({ ...base, position: 900, onHand: 900, net: 0, recommended: 0 })).toBe("Stock 900; orders next 2 days 480; safety 90; target 570. Stock covers the target: nothing to produce.");
  });
  it("shows reserved/incoming, estimated demand and capacity caps", () => {
    const s = explain({ ...base, reserved: 10, incoming: 30, position: 140, forecastConfirmed: 400, forecastEstimated: 80, recommended: 432, capped: true, coverageDays: 1 });
    expect(s).toContain("on hand 120, reserve 0, reserved 10, incoming 30");
    expect(s).toContain("orders next 1 day 480 (400 confirmed, 80 estimated from history)");
    expect(s).toContain("capped by capacity to 432 = 3 pallets x 144");
  });
});
