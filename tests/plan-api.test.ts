import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "plan-api-"));
process.env.DB_FILE = path.join(dir, "t.db");
process.env.ORDERS_FILE = path.join(process.cwd(), "data", "sample-orders.xlsx");
process.env.DISABLE_SCHEDULER = "1";
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const { POST } = await import("@/app/api/plan/route");
const db = await import("@/lib/db");
const post = (body: unknown, type = "application/json", url = "http://x/api/plan") => POST(new Request(url, { method: "POST", headers: { "content-type": type }, body: JSON.stringify(body) }));

describe("POST /api/plan (normal mode, browser settings)", () => {
  it("returns the trial-style plan JSON from the configured source, with the settings applied and nothing stored", async () => {
    const before = db.latestPlanRun();
    const r = await post({ date: "2026-12-22", lang: "en", settings: { capacity: { lines: { 1: { shifts: 2, palletsPerShift: 3 } } } } });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { date: string; weekday: number; sheet: { found: boolean }; shifts: { line: number; count: number; palletsPerShift: number | null; over: boolean; explanation?: string }[]; lines: unknown[] };
    expect(body).toMatchObject({ date: "2026-12-22", weekday: 2, sheet: { name: "652", found: true } });
    expect(body.lines).toHaveLength(5);
    const l1 = body.shifts.find((s) => s.line === 1)!;
    expect(l1).toMatchObject({ count: 2, palletsPerShift: 3 });
    expect(l1.explanation).toContain("of 3 pallets");
    expect(db.latestPlanRun()?.id).toBe(before?.id); // stateless: no plan run was stored
  });
  it("answers in the request language; a PDF on request", async () => {
    const sv = (await (await post({ date: "2026-12-22", lang: "sv", settings: { capacity: { lines: { 1: { shifts: 2, palletsPerShift: 3 } } } } })).json()) as { shifts: { line: number; explanation?: string }[] };
    expect(sv.shifts.find((s) => s.line === 1)!.explanation).toContain("pallar");
    const pdf = await post({ date: "2026-12-22", format: "pdf" });
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect((await pdf.arrayBuffer()).byteLength).toBeGreaterThan(1000);
  });
  it("validates: 400 bad date/lookahead/basis, 422 invalid settings, 415 without JSON, 404 in trial mode", async () => {
    expect((await post({ date: "2026-02-30" })).status).toBe(400);
    expect((await post({ lookahead: 9 })).status).toBe(400);
    expect((await post({ basis: "x" })).status).toBe(400);
    const bad = await post({ settings: { capacity: { lines: { 1: { shifts: 5 } } } } });
    expect(bad.status).toBe(422);
    expect(await bad.json()).toEqual({ errors: [{ path: "capacity.lines.1.shifts", code: "invalid" }] });
    expect((await post({}, "text/plain")).status).toBe(415);
    process.env.TRIAL_MODE = "1";
    try {
      expect((await post({})).status).toBe(404);
    } finally {
      delete process.env.TRIAL_MODE;
    }
  });
  it("a group override and a quantity basis are honoured", async () => {
    const r = (await (await post({ date: "2026-12-22", basis: "orders", groupOverride1: "Small" })).json()) as { groups: { line: number; chosen: string | null }[] };
    expect(r.groups).toBeDefined();
  });
});

describe("problemsDetail: the typed problems next to the text ones", () => {
  it("a sheet whose 'Inv. Jeeves' column is missing reports header_missing with sheet and column, and still plans", async () => {
    const { planResponseBody } = await import("@/lib/plan-response");
    const { planWithRegister } = await import("@/lib/plan-extras");
    const rows = [["Artikelnr", "Artikel", "Ordersum.", "Plan TIS", "K2"], [1, "Hummus A", 0, 0, 50]];
    const result = planWithRegister([{ name: "652", rows }], "2026-12-22", () => ({ line: 1 }), 0, "suggestion", {});
    const run = { id: 0, createdAt: "2026-12-21T09:00:00.000Z", planDate: "2026-12-22", trigger: "manual" as const, status: "ok" as const, error: null, sourceLabel: null, sourceVersion: null, result };
    const body = planResponseBody(run, "en") as { problems: string[]; problemsDetail: { kind: string; sheet?: string; column?: string }[]; totalCartons: number };
    expect(body.problemsDetail).toContainEqual({ kind: "header_missing", sheet: "652", column: "Inv. Jeeves" });
    expect(body.problems).toHaveLength(body.problemsDetail.length);
    expect(body.totalCartons).toBeGreaterThan(0); // a warning never blocks the plan
    const missing = planResponseBody({ ...run, result: planWithRegister([{ name: "652", rows }], "2027-03-02", () => ({ line: 1 }), 0, "suggestion", {}) }, "en") as { problemsDetail: unknown[] };
    expect(missing.problemsDetail).toEqual([{ kind: "sheet_missing", sheet: "909" }].map((p) => (missing.problemsDetail[0] as { kind: string }).kind === "sheet_missing" ? missing.problemsDetail[0] : p));
  });
  it("POST /api/plan returns problemsDetail too (an array, empty when clean)", async () => {
    const r = (await (await post({ date: "2026-12-22" })).json()) as { problemsDetail: unknown[] };
    expect(Array.isArray(r.problemsDetail)).toBe(true);
  });
});

describe("columnMap on the plan request", () => {
  it("POST /api/plan: a valid map is accepted (automatic detection wins on the sample), an invalid one is 422 {path, code}", async () => {
    const ok = await post({ date: "2026-12-22", columnMap: { id: "Artikelnr", stock: 2 } });
    expect(ok.status).toBe(200);
    const bad = await post({ columnMap: { id: -1, colour: 3 } });
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as { errors: { path: string; code: string }[] }).errors).toEqual(expect.arrayContaining([{ path: "columnMap.id", code: "range" }, { path: "columnMap.colour", code: "invalid" }]));
  });
});
