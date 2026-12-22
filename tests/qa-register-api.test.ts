// QA: register routes (POST add, DELETE row, 422 handling, trial 404, plan-run growth) against a throwaway DB.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "qa-regapi-"));
process.env.DB_FILE = path.join(dir, "t.db");
process.env.ORDERS_FILE = path.join(process.cwd(), "data", "sample-orders.xlsx");
process.env.DISABLE_SCHEDULER = "1";

let col: typeof import("@/app/api/register/route");
let item: typeof import("@/app/api/register/[id]/route");
let db: typeof import("@/lib/db");
beforeAll(async () => {
  col = await import("@/app/api/register/route");
  item = await import("@/app/api/register/[id]/route");
  db = await import("@/lib/db");
  await (await import("@/lib/run-plan")).runPlan("manual", new Date("2026-12-21T09:00:00Z")); // seeds rows from the sheet
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const req = (method: string, body?: unknown, type = "application/json") =>
  new Request("http://x/api/register", { method, headers: { "content-type": type }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const json = async (r: Response) => (await r.json()) as { rows?: { id: string; name: string; reserve?: number }[]; errors?: { id: string; field: string; code: string }[]; error?: string };
const runs = () => (db.db().prepare("SELECT COUNT(*) AS n FROM plan_runs").get() as { n: number }).n;

describe("POST /api/register (add product)", () => {
  it("adds a row; it shows up in GET and keeps digits in the name", async () => {
    const r = await col.POST(req("POST", { id: "900001", name: "Test Hummus 275gx6" }));
    expect(r.status).toBe(201);
    expect((await json(r)).rows!.find((x) => x.id === "900001")).toMatchObject({ name: "Test Hummus 275gx6" });
    expect((await json(await col.GET())).rows!.map((x) => x.id)).toContain("900001");
  });
  it("422 with every error and adds nothing: letters in id, empty name, duplicate id", async () => {
    const before = db.getRegister();
    for (const [body, expected] of [
      [{ id: "12ab", name: "X" }, [{ field: "id", code: "id_not_digits" }]],
      [{ id: "900002", name: "   " }, [{ field: "name", code: "required" }]],
      [{ id: "900001", name: "Dup" }, [{ field: "id", code: "invalid" }]],
      [{ id: "", name: "" }, [{ field: "id", code: "required" }, { field: "name", code: "required" }]],
    ] as const) {
      const r = await col.POST(req("POST", body));
      expect(r.status, JSON.stringify(body)).toBe(422);
      expect((await json(r)).errors).toEqual(expected.map((e) => expect.objectContaining(e)));
    }
    expect(db.getRegister()).toEqual(before);
  });
  it("rejects hostile bodies without throwing", async () => {
    for (const body of [null, [], "x", 5, { id: { a: 1 }, name: ["x"] }, { id: "1".repeat(31), name: "a" }]) {
      const r = await col.POST(req("POST", body));
      expect([415, 422], JSON.stringify(body)).toContain(r.status);
    }
  });
  it("needs a JSON content type (415), also for a plain-text body", async () => {
    expect((await col.POST(req("POST", { id: "900003", name: "A" }, "text/plain"))).status).toBe(415);
    expect((await col.PUT(req("PUT", { rows: [] }, "application/x-www-form-urlencoded"))).status).toBe(415);
    expect((await item.PATCH(req("PATCH", { field: "name", value: "A" }, "text/plain"), ctx("900001"))).status).toBe(415);
  });
});

describe("DELETE /api/register/{id}", () => {
  it("removes an added row and clears its reserve", async () => {
    await item.PATCH(req("PATCH", { field: "reserve", value: 40 }), ctx("900001"));
    expect(db.getParams("900001").reserve).toBe(40);
    const r = await item.DELETE(req("DELETE"), ctx("900001"));
    expect(r.status).toBe(200);
    expect((await json(r)).rows!.map((x) => x.id)).not.toContain("900001");
    expect(db.getParams("900001").reserve).toBeNull();
  });
  it("404 for an unknown row, 422 for a malformed id (letters, path tricks, huge)", async () => {
    expect((await item.DELETE(req("DELETE"), ctx("777777"))).status).toBe(404);
    for (const id of ["abc", "1;DROP TABLE products", "../x", "1".repeat(31), "", "-1", "1.5"]) {
      expect((await item.DELETE(req("DELETE"), ctx(id))).status, id).toBe(422);
    }
    expect(db.db().prepare("SELECT COUNT(*) AS n FROM products").get()).toBeTruthy(); // table still there
  });
  it("deleting a product that is still on the order sheet brings it back as a seeded row, with its default values", async () => {
    await item.PATCH(req("PATCH", { field: "allergen", value: "Sesam" }), ctx("100101"));
    expect(db.getRegister()["100101"]).toMatchObject({ allergen: "Sesam" });
    await item.DELETE(req("DELETE"), ctx("100101"));
    const row = (await json(await col.GET())).rows!.find((x) => x.id === "100101")!;
    expect(row).toBeTruthy();
    expect(row).not.toHaveProperty("allergen");
  });
  it("deleting twice: second call is a clean 200 or 404, never a 500", async () => {
    await col.POST(req("POST", { id: "900010", name: "Temp" }));
    await item.DELETE(req("DELETE"), ctx("900010"));
    expect([200, 404]).toContain((await item.DELETE(req("DELETE"), ctx("900010"))).status);
  });
});

describe("422 never saves and never re-plans", () => {
  it("an invalid PATCH leaves the register and the plan-run count unchanged", async () => {
    const before = { reg: JSON.stringify(db.getRegister()), n: runs() };
    for (const b of [{ field: "cartonCount", value: "1.5" }, { field: "reserve", value: "-1" }, { field: "nope", value: 1 }, { field: "id", value: "5" }, {}]) {
      const r = await item.PATCH(req("PATCH", b), ctx("100102"));
      expect(r.status, JSON.stringify(b)).toBe(422);
      expect(Array.isArray((await json(r)).errors)).toBe(true);
    }
    expect(JSON.stringify(db.getRegister())).toBe(before.reg);
    expect(runs()).toBe(before.n);
  });
  it("PUT 422 saves nothing", async () => {
    const before = JSON.stringify(db.getRegister());
    const r = await col.PUT(req("PUT", { rows: [{ id: "100102", name: "Ok", reserve: -3 }, { id: "x", name: "Bad" }] }));
    expect(r.status).toBe(422);
    expect(JSON.stringify(db.getRegister())).toBe(before);
  });
});

describe("plan runs created by register edits", () => {
  it("BUG#R3 (fixed): editing cells does not grow plan_runs without bound (each edit stores a full plan)", async () => {
    const n0 = runs();
    for (let i = 0; i < 25; i++) await item.PATCH(req("PATCH", { field: "reserve", value: String(i) }), ctx("100103"));
    expect(runs() - n0).toBeLessThan(5);
  });
});

describe("trial mode keeps the register in the browser: every register route is 404", () => {
  it("GET/PUT/POST/PATCH/DELETE", async () => {
    process.env.TRIAL_MODE = "1";
    try {
      expect((await col.GET()).status).toBe(404);
      expect((await col.PUT(req("PUT", { rows: [] }))).status).toBe(404);
      expect((await col.POST(req("POST", { id: "1", name: "a" }))).status).toBe(404);
      expect((await item.PATCH(req("PATCH", { field: "name", value: "a" }), ctx("1"))).status).toBe(404);
      expect((await item.DELETE(req("DELETE"), ctx("1"))).status).toBe(404);
    } finally { delete process.env.TRIAL_MODE; }
  });
});

describe("known bugs from the review pass", () => {
  it("BUG#R4 (fixed): editing the register must not erase the reserve of a product that is merely not in the row set", async () => {
    db.saveParams("123", { reserve: 500 }); // set on the dashboard side; 123 is on neither the sheet nor the register
    const r = await item.PATCH(req("PATCH", { field: "allergen", value: "Sesam" }), ctx("100104"));
    expect(r.status).toBe(200);
    expect(db.getParams("123").reserve).toBe(500);
  });
});

describe("fixes verified", () => {
  it("a body over 1 MB is refused with 413 on every JSON write route", async () => {
    const big = { rows: [], pad: "x".repeat(1_100_000) };
    expect((await col.PUT(req("PUT", big))).status).toBe(413);
    expect((await col.POST(req("POST", { id: "9", name: "x".repeat(1_100_000) }))).status).toBe(413);
    expect((await item.PATCH(req("PATCH", { field: "name", value: "x".repeat(1_100_000) }), ctx("100101"))).status).toBe(413);
  });
  it("a PATCH that changes nothing does not re-plan", async () => {
    await item.PATCH(req("PATCH", { field: "reserve", value: "5" }), ctx("100104"));
    const n = runs();
    await item.PATCH(req("PATCH", { field: "reserve", value: "5" }), ctx("100104"));
    expect(runs()).toBe(n);
  });
  it("edits within a minute replace the latest manual run instead of adding one", async () => {
    await item.PATCH(req("PATCH", { field: "reserve", value: "6" }), ctx("100104"));
    const n = runs();
    for (let i = 7; i < 12; i++) await item.PATCH(req("PATCH", { field: "reserve", value: String(i) }), ctx("100104"));
    expect(runs()).toBe(n);
    expect(db.getParams("100104").reserve).toBe(11); // the edits themselves all landed
  });
});
