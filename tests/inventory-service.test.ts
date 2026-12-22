// API behaviour against a throwaway SQLite file and the made-up sample workbook.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "planner-test-"));
process.env.DB_FILE = path.join(dir, "test.db");
process.env.ORDERS_FILE = path.join(process.cwd(), "data", "sample-orders.xlsx");

type Service = typeof import("@/lib/inventory-service");
type Db = typeof import("@/lib/db");
let svc: Service;
let db: Db;
beforeAll(async () => {
  svc = await import("@/lib/inventory-service");
  db = await import("@/lib/db");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("POST /api/movements", () => {
  it("stores a movement and lists it back", async () => {
    const r = await svc.createMovement({ productId: "100101", date: "2026-12-21", kind: "count", quantity: 500, note: " recount " });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ productId: "100101", date: "2026-12-21", kind: "count", quantity: 500, note: "recount", source: "manual" });
    const list = svc.movementsResponse(new URL("http://x/api/movements?productId=100101&from=2026-12-01&to=2026-12-31"));
    expect((list.body as { movements: unknown[] }).movements).toHaveLength(1);
  });

  it.each([
    [{ productId: "", date: "2026-12-21", kind: "count", quantity: 1 }, "invalid_product"],
    [{ productId: "1", date: "21/12/2026", kind: "count", quantity: 1 }, "invalid_date"],
    [{ productId: "1", date: "2026-02-31", kind: "count", quantity: 1 }, "invalid_date"],
    [{ productId: "1", date: "2026-12-21", kind: "sale", quantity: 1 }, "invalid_kind"],
    [{ productId: "1", date: "2026-12-21", kind: "count", quantity: "5" }, "invalid_quantity"],
    [{ productId: "1", date: "2026-12-21", kind: "production", quantity: -5 }, "invalid_quantity"],
    [{ productId: "1", date: "2026-12-21", kind: "count", quantity: NaN }, "invalid_quantity"],
    [null, "invalid_product"],
  ])("rejects %j", async (body, error) => {
    expect(await svc.createMovement(body)).toEqual({ status: 400, body: { error } });
  });

  it("allows a negative adjustment", async () => {
    expect((await svc.createMovement({ productId: "100101", date: "2026-12-21", kind: "adjustment", quantity: -12 })).status).toBe(201);
  });

  it("rejects a product that is not in the workbook", async () => {
    expect(await svc.createMovement({ productId: "999999", date: "2026-12-21", kind: "count", quantity: 1 })).toEqual({ status: 404, body: { error: "unknown_product" } });
    expect(db.listMovements({ productId: "999999" })).toEqual([]);
  });
});

describe("request hardening", () => {
  it("accepts only a sane movement date window", async () => {
    expect(svc.isMovementDate("2026-12-21", "2026-12-21")).toBe(true);
    expect(svc.isMovementDate("0001-01-01", "2026-12-21")).toBe(false);
    expect(svc.isMovementDate("9999-12-31", "2026-12-21")).toBe(false);
    expect(svc.isMovementDate("2020-01-01", "2026-12-21")).toBe(false); // more than ~3 years back
    expect(await svc.createMovement({ productId: "100101", date: "0001-01-01", kind: "count", quantity: 1 })).toEqual({ status: 400, body: { error: "invalid_date" } });
    expect((await svc.completeProduction("100101", { date: "9999-12-31", quantity: 1 })).body).toEqual({ error: "invalid_date" });
  });
  it("requires a JSON content type on writes", () => {
    const req = (type?: string) => new Request("http://x/api/movements", { method: "POST", headers: type ? { "content-type": type } : {}, body: "{}" });
    expect(svc.isJsonRequest(req("application/json"))).toBe(true);
    expect(svc.isJsonRequest(req("application/json; charset=utf-8"))).toBe(true);
    expect(svc.isJsonRequest(req("text/plain"))).toBe(false); // what a cross-site form can send
    expect(svc.isJsonRequest(req("application/x-www-form-urlencoded"))).toBe(false);
    expect(svc.isJsonRequest(new Request("http://x", { method: "POST" }))).toBe(false);
  });
});

describe("POST /api/production/{id}/complete", () => {
  it("records the actual quantity and replaces an earlier completion for the same day", async () => {
    await svc.completeProduction("100102", { date: "2026-12-22", quantity: 288 });
    const second = await svc.completeProduction("100102", { date: "2026-12-22", quantity: 144 });
    expect(second.status).toBe(200);
    const rows = db.listMovements({ productId: "100102", from: "2026-12-22", to: "2026-12-22" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "production", quantity: 144, source: "production_complete" });
  });

  it("takes the quantity from the latest plan when none is given, 404 when there is none", async () => {
    expect(await svc.completeProduction("100103", { date: "2026-12-23" })).toEqual({ status: 404, body: { error: "no_quantity" } });
    db.insertPlanRun({
      createdAt: "2026-12-22T14:00:00Z", planDate: "2026-12-23", trigger: "manual", status: "ok", error: null, sourceLabel: null, sourceVersion: null,
      result: { lines: [{ line: 1, items: [{ id: "100103", product: "X", cartons: 80, stock: 0, orders: 80, ordersAhead: 0, plannerPlan: 0, quantity: 80, info: { line: 1 } }] }], totalCartons: 80, products: [], lookaheadDays: 1, problems: [] },
    } as never);
    const r = await svc.completeProduction("100103", { date: "2026-12-23" });
    expect(r.status).toBe(200);
    expect((r.body as { movement: { quantity: number } }).movement.quantity).toBe(80);
  });

  it("validates input", async () => {
    expect((await svc.completeProduction("bad id!", {})).status).toBe(400);
    expect((await svc.completeProduction("1", { quantity: -1 })).body).toEqual({ error: "invalid_quantity" });
    expect((await svc.completeProduction("1", { date: "nope", quantity: 1 })).body).toEqual({ error: "invalid_date" });
    expect(await svc.completeProduction("999999", { quantity: 1 })).toEqual({ status: 404, body: { error: "unknown_product" } });
  });
});

describe("PUT /api/product-params", () => {
  it("saves values, keeps unmentioned ones and clears with null", async () => {
    expect((await svc.updateParams({ productId: "100101", safety: 90, batchSize: 144 })).body).toMatchObject({ params: { safety: 90, batchSize: 144, leadTimeDays: null } });
    expect((await svc.updateParams({ productId: "100101", leadTimeDays: 1 })).body).toMatchObject({ params: { safety: 90, batchSize: 144, leadTimeDays: 1 } });
    expect((await svc.updateParams({ productId: "100101", safety: null })).body).toMatchObject({ params: { safety: null, batchSize: 144 } });
  });
  it("rejects min above max and fractional whole-number fields", async () => {
    expect((await svc.updateParams({ productId: "100104", minLevel: 500, maxLevel: 100 })).body).toEqual({ error: "min_exceeds_max" });
    await svc.updateParams({ productId: "100104", maxLevel: 100 });
    expect((await svc.updateParams({ productId: "100104", minLevel: 500 })).body).toEqual({ error: "min_exceeds_max" }); // checked against the saved max
    expect((await svc.updateParams({ productId: "100104", batchSize: 0.5 })).body).toEqual({ error: "invalid_batchSize" });
    expect((await svc.updateParams({ productId: "100104", batchSize: 0 })).body).toEqual({ error: "invalid_batchSize" });
    expect((await svc.updateParams({ productId: "100104", coverageDays: 2.5 })).body).toEqual({ error: "invalid_coverageDays" });
    expect((await svc.updateParams({ productId: "100104", leadTimeDays: 1.5 })).body).toEqual({ error: "invalid_leadTimeDays" });
  });
  it("rejects bad numbers", async () => {
    expect((await svc.updateParams({ productId: "100102", safety: -1 })).body).toEqual({ error: "invalid_safety" });
    expect((await svc.updateParams({ productId: "100102", coverageDays: 0 })).body).toEqual({ error: "invalid_coverageDays" });
    expect((await svc.updateParams({ productId: "100102", batchSize: "x" })).body).toEqual({ error: "invalid_batchSize" });
  });
});

describe("GET /api/inventory and /api/projection (sample workbook)", () => {
  it("returns the contract shape for every product, with recorded data applied", async () => {
    const r = await svc.inventoryResponse("2026-12-22"); // week 52 = sheet "652"
    expect(r.status).toBe(200);
    const body = r.body as { date: string; items: Record<string, unknown>[]; problems: string[] };
    expect(body.items.length).toBeGreaterThan(5);
    const hummus = body.items.find((i) => i.id === "100101")!;
    expect(Object.keys(hummus).sort()).toEqual(
      ["adjustmentsApplied", "available", "batches", "capped", "excessDate", "inProgress", "plannedProduction", "explanation", "explanationParts", "forecast", "id", "incoming", "line", "name", "netRequirement", "nextCycleDate", "onHand", "params", "position", "productionDate", "recommended", "reserve", "reserved", "shortageDate", "status", "target"].sort(),
    );
    expect(hummus.params).toMatchObject({ safety: { assumed: true } }); // the saved safety was cleared above: back to the derived default
    expect(hummus.params).toMatchObject({ batchSize: { value: 144, assumed: false }, leadTimeDays: { value: 1, assumed: false } });
    expect(hummus).not.toHaveProperty("series");
    expect(hummus.params).toHaveProperty("reserve");
    const totals = body as unknown as { totals: Record<string, number> };
    expect(Object.keys(totals.totals).sort()).toEqual(["available", "forecast", "inProgress", "incoming", "onHand", "plannedProduction", "recommended", "reserve", "reserved", "safety"]);
    expect(totals.totals.onHand).toBeCloseTo(body.items.reduce((s, i) => s + (i.onHand as number), 0));
    // the count of 500 on 2026-12-21 plus nothing else: on hand on the 22nd = 500 - 12 (adjustment) - Monday's orders
    expect(typeof hummus.onHand).toBe("number");
    expect(typeof hummus.explanation).toBe("string");
  });

  it("validates the date and answers for a date with no sheet", async () => {
    expect((await svc.inventoryResponse("22-12-2026")).body).toEqual({ error: "invalid_date" });
    const none = await svc.inventoryResponse("2030-01-07");
    expect(none.status).toBe(200);
    expect((none.body as { items: unknown[]; problems: string[] }).items).toEqual([]);
    expect((none.body as { problems: string[] }).problems[0]).toContain("No week sheet");
  });

  it("localises the explanation with ?lang=", async () => {
    const sv = (await svc.inventoryResponse("2026-12-22", "sv")).body as { items: { explanation: string }[] };
    expect(sv.items[0].explanation).toMatch(/^Lager /);
    expect(((await svc.inventoryResponse("2026-12-22", "en")).body as { items: { explanation: string }[] }).items[0].explanation).toMatch(/^Stock /);
    expect((await svc.inventoryResponse("2026-12-22", "de")).body).toEqual({ error: "invalid_lang" });
  });

  it("projects day by day", async () => {
    const r = await svc.projectionResponse("2026-12-22", "7");
    const body = r.body as { dates: string[]; items: { id: string; stock: number[]; withPlan: number[]; target: number[] }[] };
    expect(body.dates).toHaveLength(7);
    for (const i of body.items) expect([i.stock.length, i.withPlan.length, i.target.length]).toEqual([7, 7, 7]);
    expect((await svc.projectionResponse("2026-12-22", "0")).body).toEqual({ error: "invalid_days" });
    expect((await svc.projectionResponse("2026-12-22", "61")).body).toEqual({ error: "invalid_days" });
    expect((await svc.projectionResponse("x", null)).body).toEqual({ error: "invalid_date" });
  });
});

describe("PUT /api/product-params: unknown product", () => {
  it("returns 404 for an article number that is not in the workbook", async () => {
    expect(await svc.updateParams({ productId: "999999", safety: 1 })).toEqual({ status: 404, body: { error: "unknown_product" } });
  });
});

describe("production completion supersedes manual production", () => {
  it("replaces a manual production entry for the same day and refuses a later one (no double count)", async () => {
    const day = "2026-12-21";
    await svc.createMovement({ productId: "100104", date: day, kind: "production", quantity: 50 });
    await svc.createMovement({ productId: "100104", date: day, kind: "production", quantity: 20 });
    const done = await svc.completeProduction("100104", { date: day, quantity: 60 });
    expect(done.status).toBe(200);
    const rows = db.listMovements({ productId: "100104", from: day, to: day }).filter((m) => m.kind === "production");
    expect(rows.map((m) => [m.quantity, m.source])).toEqual([[60, "production_complete"]]);
    expect(await svc.createMovement({ productId: "100104", date: day, kind: "production", quantity: 5 })).toEqual({ status: 409, body: { error: "production_already_completed" } });
    // other kinds and other days are unaffected
    expect((await svc.createMovement({ productId: "100104", date: day, kind: "adjustment", quantity: -1 })).status).toBe(201);
    expect((await svc.createMovement({ productId: "100104", date: "2026-12-22", kind: "production", quantity: 5 })).status).toBe(201);
  });
});


describe("register cartons per pallet drive the rounding", () => {
  it("GET /api/inventory rounds up to whole pallets of the register's cartonCount (batchSize setting cleared)", async () => {
    await svc.updateParams({ productId: "100101", batchSize: null });
    db.saveRegister({ "100101": { name: "Hummus Original", cartonCount: 144 } });
    const r = await svc.inventoryResponse("2026-12-22");
    const item = (r.body as { items: { id: string; params: { batchSize: Record<string, unknown> }; recommended: number }[] }).items.find((i) => i.id === "100101")!;
    expect(item.params.batchSize).toEqual({ value: 144, assumed: false, source: "register" });
    expect(item.recommended % 144).toBe(0);
  });
});
