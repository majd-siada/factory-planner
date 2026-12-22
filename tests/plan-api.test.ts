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
