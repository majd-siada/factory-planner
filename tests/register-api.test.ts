// Register API against a throwaway SQLite file and the made-up sample workbook.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "register-test-"));
process.env.DB_FILE = path.join(dir, "test.db");
process.env.ORDERS_FILE = path.join(process.cwd(), "data", "sample-orders.xlsx");
process.env.DISABLE_SCHEDULER = "1";

type Svc = typeof import("@/lib/register-service");
let svc: Svc;
let db: typeof import("@/lib/db");
let collection: typeof import("@/app/api/register/route");
let item: typeof import("@/app/api/register/[id]/route");
beforeAll(async () => {
  svc = await import("@/lib/register-service");
  db = await import("@/lib/db");
  collection = await import("@/app/api/register/route");
  item = await import("@/app/api/register/[id]/route");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const json = (method: string, body: unknown, type = "application/json") =>
  new Request("http://x/api/register", { method, headers: { "content-type": type }, body: JSON.stringify(body) });
const body = async (r: Response) => (await r.json()) as Record<string, unknown>;
const rowsOf = (b: unknown) => (b as { rows: Record<string, unknown>[] }).rows;

describe("GET /api/register", () => {
  it("lists the products of the latest sheet (seeded with the full sheet name) once a plan has run", async () => {
    await (await import("@/lib/run-plan")).runPlan("manual", new Date("2026-12-20T10:00:00Z"));
    const r = svc.registerGet();
    expect(r.status).toBe(200);
    const rows = rowsOf(r.body);
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.every((x) => /^\d+$/.test(x.id as string) && typeof x.name === "string" && (x.name as string).length > 0)).toBe(true);
    expect(rows.find((x) => x.id === "100101")).toMatchObject({ name: "Hummus Original 275gx6", spec: "275gx6" }); // seeded from the sheet name
    expect((r.body as { groups: unknown[] }).groups).toEqual([]);
  });
});

describe("PUT /api/register", () => {
  const rows = [
    { id: "100101", name: "Hummus Original", allergen: "Sesam", group: "Medium/Large", cartonCount: 144, reserve: 20, line: 1 },
    { id: "100102", name: "Hummus Hot", group: "Small", line: 1 },
    { id: "100201", name: "Falafel", group: "Large", line: 2 },
  ];

  it("replaces the register; reserve is shared with product_params; groups are listed per line", async () => {
    const res = await collection.PUT(json("PUT", { rows }));
    expect(res.status).toBe(200);
    expect(rowsOf(await body(res)).map((r) => r.id)).toEqual(expect.arrayContaining(["100101", "100102", "100201"]));
    expect(db.getParams("100101").reserve).toBe(20); // the dashboard reads the same value
    expect(db.getRegister()["100101"]).toMatchObject({ name: "Hummus Original", group: "Medium/Large", cartonCount: 144, line: 1 });
    expect(db.getRegister()["100101"]).not.toHaveProperty("reserve");
    const got = (await body(await collection.GET())) as { rows: Record<string, unknown>[]; groups: unknown[] };
    expect(got.rows.find((r) => r.id === "100101")).toMatchObject({ reserve: 20, cartonCount: 144 });
    expect(got.groups).toEqual([{ line: 1, names: ["Medium/Large", "Small"] }, { line: 2, names: ["Large"] }]);
  });

  it("answers 422 with every error and saves nothing when a cell is invalid", async () => {
    const before = JSON.stringify(db.getRegister());
    const res = await collection.PUT(json("PUT", { rows: [{ id: "x1", name: "Bad 1" }, { id: "100101", name: "Ok", reserve: -5, cartonCount: 1.5 }] }));
    expect(res.status).toBe(422);
    expect((await body(res)).errors).toEqual([
      { id: "x1", field: "id", code: "id_not_digits" },
      { id: "100101", field: "cartonCount", code: "not_whole" },
      { id: "100101", field: "reserve", code: "negative" },
    ]);
    expect(JSON.stringify(db.getRegister())).toBe(before);
    expect(db.getParams("100101").reserve).toBe(20);
    expect((await collection.PUT(json("PUT", { rows: [{ id: "100101", name: "" }] }))).status).toBe(422); // name required
    expect((await collection.PUT(json("PUT", { nope: 1 }))).status).toBe(422);
  });

  it("requires a JSON content type (415)", async () => {
    expect((await collection.PUT(json("PUT", { rows }, "text/plain"))).status).toBe(415);
    expect((await item.PATCH(json("PATCH", { field: "reserve", value: 1 }, "text/plain"), { params: Promise.resolve({ id: "100101" }) })).status).toBe(415);
  });

  it("a full replace removes rows that are gone and clears their reserve", async () => {
    await collection.PUT(json("PUT", { rows: [{ id: "100102", name: "Hummus Hot", group: "Small", line: 1 }] }));
    expect(Object.keys(db.getRegister())).toEqual(["100102"]);
    expect(db.getParams("100101").reserve).toBeNull();
  });
});

describe("PATCH /api/register/{id}", () => {
  const patch = (id: string, b: unknown) => item.PATCH(json("PATCH", b), { params: Promise.resolve({ id }) });

  it("changes one cell, clears a cell with an empty value, and shares reserve with product_params", async () => {
    let res = await patch("100102", { field: "allergen", value: " Sesam " });
    expect(res.status).toBe(200);
    expect(db.getRegister()["100102"]).toMatchObject({ allergen: "Sesam", group: "Small" });
    res = await patch("100102", { field: "reserve", value: "12" });
    expect(rowsOf(await body(res)).find((r) => r.id === "100102")).toMatchObject({ reserve: 12 });
    expect(db.getParams("100102").reserve).toBe(12);
    await patch("100102", { field: "allergen", value: "" });
    expect(db.getRegister()["100102"]).not.toHaveProperty("allergen");
    await patch("100102", { field: "reserve", value: null });
    expect(db.getParams("100102").reserve).toBeNull();
  });

  it("422 for an invalid value (nothing saved), the key cannot be patched, 404 for an unknown row", async () => {
    let res = await patch("100102", { field: "cartonCount", value: "-4" });
    expect(res.status).toBe(422);
    expect(await body(res)).toEqual({ errors: [{ id: "100102", field: "cartonCount", code: "not_positive" }] });
    expect(db.getRegister()["100102"]).not.toHaveProperty("cartonCount");
    res = await patch("100102", { field: "name", value: "Hummus 275gx6" });
    expect(res.status).toBe(200); // digits are fine in a name
    res = await patch("100102", { field: "name", value: "" });
    expect((await body(res)).errors).toEqual([{ id: "100102", field: "name", code: "required" }]);
    expect((await patch("100102", { field: "id", value: "5" })).status).toBe(422);
    expect((await patch("100102", { field: "bogus", value: "5" })).status).toBe(422);
    expect((await patch("abc", { field: "reserve", value: 1 })).status).toBe(422);
    expect((await patch("999999", { field: "reserve", value: 1 })).status).toBe(404);
  });
});

describe("POST /api/register (add) and DELETE /api/register/{id}", () => {
  const post = (b: unknown) => collection.POST(json("POST", b));
  const del = (id: string) => item.DELETE(new Request("http://x", { method: "DELETE" }), { params: Promise.resolve({ id }) });

  it("adds a row, rejects bad or duplicate input", async () => {
    let res = await post({ id: "555001", name: "Ny Produkt" });
    expect(res.status).toBe(201);
    expect(rowsOf(await body(res)).find((r) => r.id === "555001")).toMatchObject({ name: "Ny Produkt" });
    res = await post({ id: "555001", name: "Igen" });
    expect(res.status).toBe(422);
    expect((await body(res)).errors).toEqual([{ id: "555001", field: "id", code: "invalid" }]);
    res = await post({ id: "5x", name: "Ny 2" });
    expect((await body(res)).errors).toEqual([{ id: "5x", field: "id", code: "id_not_digits" }]);
    expect((await post({})).status).toBe(422);
    expect((await collection.POST(json("POST", { id: "1", name: "A" }, "text/plain"))).status).toBe(415);
  });

  it("deletes a saved row and clears its reserve; a sheet product comes back seeded", async () => {
    await item.PATCH(json("PATCH", { field: "reserve", value: 9 }), { params: Promise.resolve({ id: "555001" }) });
    expect(db.getParams("555001").reserve).toBe(9);
    const res = await del("555001");
    expect(res.status).toBe(200);
    expect(rowsOf(await body(res)).some((r) => r.id === "555001")).toBe(false);
    expect(db.getParams("555001").reserve).toBeNull();
    expect((await del("555001")).status).toBe(404);
    expect((await del("x")).status).toBe(422);
  });

  it("PUT of the rows exactly as GET returned them (seeded names with digits) works", async () => {
    const rows = rowsOf(await body(await collection.GET()));
    const res = await collection.PUT(json("PUT", { rows }));
    expect(res.status).toBe(200);
  });
});

describe("register writes: virtual seeds, no-op edits, body size", () => {
  it("rows still equal to their seed are not persisted, so unknown-product warnings survive an edit", async () => {
    await collection.PUT(json("PUT", { rows: [] })); // empty the saved register
    const before = rowsOf(await body(await collection.GET()));
    expect(before.length).toBeGreaterThan(5);
    const target = before[0].id as string;
    await item.PATCH(json("PATCH", { field: "allergen", value: "Sesam" }), { params: Promise.resolve({ id: target }) });
    expect(Object.keys(db.getRegister())).toEqual([target]); // only the edited row is saved
  });

  it("an edit that changes nothing reports changed:false (the route does not re-plan)", () => {
    const row = svc.loadRegisterRows()[0];
    expect(svc.patchRegisterCell(row.id, "allergen", "Sesam").changed).toBe(false); // already Sesam
    expect(svc.patchRegisterCell(row.id, "allergen", "Fisk").changed).toBe(true);
  });

  it("a reserve of a product that is not in the row set survives register edits", async () => {
    db.saveParams("123", { reserve: 500 });
    const row = svc.loadRegisterRows()[0];
    svc.patchRegisterCell(row.id, "brand", "Sevan");
    expect(db.getParams("123").reserve).toBe(500);
  });

  it("answers 413 for a body over the size cap", async () => {
    const big = new Request("http://x/api/register", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ rows: [], pad: "x".repeat(1_100_000) }) });
    expect((await collection.PUT(big)).status).toBe(413);
  });

  it("kgPerCarton above 1000 is 'invalid', not 'negative'", async () => {
    const row = svc.loadRegisterRows()[0];
    expect(svc.patchRegisterCell(row.id, "kgPerCarton", 2000).body).toEqual({ errors: [{ id: row.id, field: "kgPerCarton", code: "invalid" }] });
    expect(svc.patchRegisterCell(row.id, "kgPerCarton", 0).body).toEqual({ errors: [{ id: row.id, field: "kgPerCarton", code: "negative" }] });
  });
});
