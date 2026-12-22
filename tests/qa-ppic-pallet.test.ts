// QA: cartons per pallet (register `cartonCount`) = positive whole number, the single source of the pallet size. PPIC contracts section 5.
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { validateCell, validateRows, validateRegisterMap } from "@/lib/register-validation";

const code = (v: unknown) => { const r = validateCell("cartonCount", v); return r.ok ? "ok" : r.code; };
const val = (v: unknown) => { const r = validateCell("cartonCount", v); return r.ok ? r.value : `ERR:${r.code}`; };

describe("cartonCount validation: a POSITIVE whole number; empty = not entered", () => {
  it.each([[144, "ok"], ["144", "ok"], ["1 200", "ok"], ["2.0", "ok"], [1, "ok"], ["", "ok"], [null, "ok"], [undefined, "ok"], ["   ", "ok"]])("%j -> %s", (v, c) => expect(code(v)).toBe(c));
  it.each([[2.5, "not_whole"], ["2,5", "not_whole"], ["abc", "not_whole"], ["1e3", "not_whole"], [NaN, "not_whole"], [Infinity, "not_whole"], [true, "not_whole"], [{}, "not_whole"], [[144], "not_whole"], [10_000_001, "not_whole"]])("%j -> %s", (v, c) => expect(code(v)).toBe(c));
  it.fails.each([[0, "not_positive"], ["0", "not_positive"], [-1, "not_positive"], ["-3", "not_positive"], ["0.0", "not_positive"], ["-0", "not_positive"]])("%j -> %s", (v, c) => expect(code(v)).toBe(c));
  it("a negative fraction is rejected too", () => expect(code(-0.5)).not.toBe("ok"));
  it("empty clears the cell; a valid string becomes a number", () => { expect(val("")).toBeUndefined(); expect(val("144")).toBe(144); });
});

describe("cartonCount is rejected by the shared validators everywhere (client and API use the same module)", () => {
  it.fails("PENDING Back end (remove .fails when landed): validateRows (PUT /api/register body): 0 and negatives give an error with row id and field", () => {
    for (const bad of [0, -1, "0"]) {
      const r = validateRows([{ id: "1", name: "A", cartonCount: bad }]);
      expect(r.errors, String(bad)).toEqual([{ id: "1", field: "cartonCount", code: "not_positive" }]);
      expect(r.rows).toEqual([]);
    }
    expect(validateRows([{ id: "1", name: "A", cartonCount: 144 }]).errors).toEqual([]);
    expect(validateRows([{ id: "1", name: "A" }]).errors).toEqual([]);
  });
  it.fails("PENDING Back end (remove .fails when landed): validateRegisterMap (trial register sent with a plan): 0 is invalid", () => {
    expect(validateRegisterMap({ "1": { name: "A", cartonCount: 0 } })).toEqual([{ id: "1", field: "cartonCount", code: "not_positive" }]);
    expect(validateRegisterMap({ "1": { name: "A", cartonCount: 144 } })).toEqual([]);
  });
});

describe("API: PUT / PATCH / POST /api/register and the trial plan answer 422 for cartonCount 0", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "qa-ppic-pallet-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const setup = async () => {
    process.env.DB_FILE = path.join(dir, "t.db");
    process.env.ORDERS_FILE = path.join(process.cwd(), "data", "sample-orders.xlsx");
    process.env.DISABLE_SCHEDULER = "1";
    const col = await import("@/app/api/register/route"), item = await import("@/app/api/register/[id]/route"), db = await import("@/lib/db");
    await (await import("@/lib/run-plan")).runPlan("manual", new Date("2026-12-21T09:00:00Z"));
    return { col, item, db };
  };
  const req = (method: string, body: unknown) => new Request("http://x/api/register", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

  it.fails("PENDING Back end (remove .fails when landed): PATCH cartonCount 0 / -5 / 2.5 / abc -> 422 and nothing saved; 144 and empty -> 200", async () => {
    const { item, db } = await setup();
    for (const [value, c] of [[0, "not_positive"], [-5, "not_positive"], [2.5, "not_whole"], ["abc", "not_whole"]] as const) {
      const r = await item.PATCH(req("PATCH", { field: "cartonCount", value }), ctx("100101"));
      expect(r.status, String(value)).toBe(422);
      expect(await r.json()).toEqual({ errors: [{ id: "100101", field: "cartonCount", code: c }] });
    }
    expect(db.getRegister()["100101"]?.cartonCount).toBeUndefined();
    expect((await item.PATCH(req("PATCH", { field: "cartonCount", value: 144 }), ctx("100101"))).status).toBe(200);
    expect(db.getRegister()["100101"]?.cartonCount).toBe(144);
    expect((await item.PATCH(req("PATCH", { field: "cartonCount", value: "" }), ctx("100101"))).status).toBe(200);
    expect(db.getRegister()["100101"]?.cartonCount).toBeUndefined();
  });
  it.fails("PENDING Back end (remove .fails when landed): PUT with cartonCount 0 -> 422, nothing saved", async () => {
    const { col, db } = await setup();
    const before = JSON.stringify(db.getRegister());
    const r = await col.PUT(req("PUT", { rows: [{ id: "100101", name: "Hummus", cartonCount: 0 }] }));
    expect(r.status).toBe(422);
    expect(JSON.stringify(db.getRegister())).toBe(before);
  });
  it.fails("PENDING Back end (remove .fails when landed): trial plan with a register that has cartonCount 0 -> 422 errors, no plan", async () => {
    process.env.TRIAL_MODE = "1";
    try {
      const { readFileSync: rf } = await import("node:fs");
      const route = await import("@/app/api/trial/plan/route");
      const form = new FormData();
      form.set("file", new File([rf("data/sample-orders.xlsx")], "s.xlsx")); form.set("date", "2026-12-22");
      form.set("register", JSON.stringify({ "100101": { name: "A", cartonCount: 0 } }));
      const r = await route.POST(new Request("http://x/api/trial/plan", { method: "POST", body: form }));
      expect(r.status).toBe(422);
      expect((await r.json() as { errors: unknown[] }).errors).toEqual([{ id: "100101", field: "cartonCount", code: "not_positive" }]);
    } finally { delete process.env.TRIAL_MODE; }
  });
});

describe("no second editable copy of the pallet size outside /register", () => {
  const files: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = path.join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx$/.test(f)) files.push(p); } };
  walk("src/app");
  it("only the register page edits cartonCount / batchSize (other pages show it and link to /register#row-<id>)", () => {
    for (const f of files.filter((f) => !f.includes(`${path.sep}register${path.sep}`))) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/name=["'](cartonCount|batchSize|palletSize)["']/);
      expect(src, f).not.toMatch(/<input[^>]*(cartonCount|batchSize|palletSize)/);
    }
  });
});
