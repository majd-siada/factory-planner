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

describe("nameFromSheet", () => {
  it.each([
    ["Sevan Hummus Original 275gx6", "Sevan Hummus Original"],
    ["Falafel Fryst 2kgx2", "Falafel Fryst"],
    ["Sevan Burgare Vego Fryst 18x90g", "Sevan Burgare Vego Fryst"],
    ["Gucamole  150 gX6", "Gucamole"],
    ["Ompackning Oliver 1kg", "Ompackning Oliver"],
  ])("%s -> %s", (n, out) => expect(svc.nameFromSheet(n)).toBe(out));
});

describe("GET /api/register", () => {
  it("lists the products of the latest sheet (names without digits) once a plan has run", async () => {
    await (await import("@/lib/run-plan")).runPlan("manual", new Date("2026-12-20T10:00:00Z"));
    const r = svc.registerGet();
    expect(r.status).toBe(200);
    const rows = rowsOf(r.body);
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.every((x) => /^\d+$/.test(x.id as string) && !/\d/.test(x.name as string))).toBe(true);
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
      { id: "x1", field: "name", code: "name_digits" },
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
    expect(await body(res)).toEqual({ errors: [{ id: "100102", field: "cartonCount", code: "negative" }] });
    expect(db.getRegister()["100102"]).not.toHaveProperty("cartonCount");
    res = await patch("100102", { field: "name", value: "Hummus 2" });
    expect((await body(res)).errors).toEqual([{ id: "100102", field: "name", code: "name_digits" }]);
    res = await patch("100102", { field: "name", value: "" });
    expect((await body(res)).errors).toEqual([{ id: "100102", field: "name", code: "required" }]);
    expect((await patch("100102", { field: "id", value: "5" })).status).toBe(422);
    expect((await patch("100102", { field: "bogus", value: "5" })).status).toBe(422);
    expect((await patch("abc", { field: "reserve", value: 1 })).status).toBe(422);
    expect((await patch("999999", { field: "reserve", value: 1 })).status).toBe(404);
  });
});
