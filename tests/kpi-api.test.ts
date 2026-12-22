import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseKpiQuery } from "@/lib/kpi-request";

const dir = mkdtempSync(path.join(tmpdir(), "kpi-api-"));
process.env.DB_FILE = path.join(dir, "t.db");
process.env.ORDERS_FILE = path.join(process.cwd(), "data", "sample-orders.xlsx");
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const route = await import("@/app/api/kpi/route");
const sample = () => new File([new Uint8Array(readFileSync("data/sample-orders.xlsx"))], "orders.xlsx");
const post = (fields: Record<string, string | File>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return route.POST(new Request("http://x/api/kpi", { method: "POST", body: form }));
};

describe("parseKpiQuery", () => {
  const q = (o: Record<string, string>) => parseKpiQuery((k) => o[k] ?? null);
  it("accepts a valid range and line", () => {
    expect(q({ from: "2026-12-14", to: "2026-12-27", line: "2", lang: "sv" })).toEqual({ ok: true, query: { fromDate: "2026-12-14", toDate: "2026-12-27", line: 2 }, lang: "sv" });
    expect(q({ from: "2026-12-14", to: "2026-12-14" })).toMatchObject({ ok: true, lang: "en" });
  });
  it.each([
    [{ from: "x", to: "2026-12-14" }, "invalid_date"],
    [{ from: "2026-02-30", to: "2026-03-01" }, "invalid_date"],
    [{ from: "2026-12-14" }, "invalid_date"],
    [{ from: "2026-12-14", to: "2026-12-01" }, "invalid_range"],
    [{ from: "2026-01-01", to: "2028-04-01" }, "invalid_range"],
    [{ from: "2026-12-14", to: "2026-12-20", line: "6" }, "invalid_line"],
  ])("rejects %j", (o, error) => expect(q(o as Record<string, string>)).toEqual({ ok: false, error }));
});

describe("POST /api/kpi", () => {
  it("returns the KPIs of an uploaded workbook (stateless)", async () => {
    const r = await post({ file: sample(), from: "2026-12-14", to: "2026-12-27", settings: JSON.stringify({ capacity: { lines: { 1: { shifts: 1, palletsPerShift: 5 } } } }), register: JSON.stringify({ "100101": { line: 1, cartonCount: 144 } }) });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { query: unknown; shortages: { count: number }; utilisation: { byDate: { line: number; capacityPallets: number | null }[] } };
    expect(body.query).toEqual({ fromDate: "2026-12-14", toDate: "2026-12-27" });
    expect(typeof body.shortages.count).toBe("number");
    for (const row of body.utilisation.byDate.filter((x) => x.line === 1)) expect(row.capacityPallets).toBe(5);
  });
  it("validates: 400 for bad input, 422 for invalid settings or register", async () => {
    expect((await post({ from: "2026-12-14", to: "2026-12-20" })).status).toBe(200); // normal mode without a file: the configured source
    expect((await post({ file: sample(), from: "x", to: "y" })).status).toBe(400);
    expect((await post({ file: new File(["x"], "a.txt"), from: "2026-12-14", to: "2026-12-20" })).status).toBe(400);
    expect((await post({ file: new File(["not an xlsx"], "a.xlsx"), from: "2026-12-14", to: "2026-12-20" })).status).toBe(400);
    const badSettings = await post({ file: sample(), from: "2026-12-14", to: "2026-12-20", settings: JSON.stringify({ capacity: { lines: { 1: { shifts: 3 } } } }) });
    expect(badSettings.status).toBe(422);
    expect(await badSettings.json()).toEqual({ errors: [{ path: "capacity.lines.1.shifts", code: "invalid" }] });
    expect((await post({ file: sample(), from: "2026-12-14", to: "2026-12-20", register: JSON.stringify({ "1": { reserve: -1 } }) })).status).toBe(422);
    expect((await post({ file: sample(), from: "2026-12-14", to: "2026-12-20", settings: "{oops" })).status).toBe(422);
  });
});

describe("GET /api/kpi (normal mode: the configured order source)", () => {
  it("reads the workbook and the stored register", async () => {
    const r = await route.GET(new Request("http://x/api/kpi?from=2026-12-14&to=2026-12-27&line=1&lang=sv"));
    expect(r.status).toBe(200);
    const body = (await r.json()) as { query: { line: number }; shortages: { explanation: string } };
    expect(body.query.line).toBe(1);
    expect(body.shortages.explanation).toContain("produkt-dagar");
    expect((await route.GET(new Request("http://x/api/kpi?from=bad&to=2026-12-27"))).status).toBe(400);
  });
  it("is 404 in trial mode", async () => {
    process.env.TRIAL_MODE = "1";
    try {
      expect((await route.GET(new Request("http://x/api/kpi?from=2026-12-14&to=2026-12-27"))).status).toBe(404);
    } finally {
      delete process.env.TRIAL_MODE;
    }
  });
});

describe("POST /api/kpi without a file", () => {
  it("normal mode reads the configured source (and the stored register); the trial needs a file", async () => {
    const r = await post({ from: "2026-12-14", to: "2026-12-27", line: "1", lang: "sv" });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { shortages: { explanation: string } }).shortages.explanation).toContain("produkt-dagar");
    process.env.TRIAL_MODE = "1";
    try {
      expect((await post({ from: "2026-12-14", to: "2026-12-27" })).status).toBe(400);
    } finally {
      delete process.env.TRIAL_MODE;
    }
  });
});

describe("cross-site multipart posts are refused", () => {
  const form = () => {
    const f = new FormData();
    f.set("file", sample());
    f.set("from", "2026-12-14");
    f.set("to", "2026-12-20");
    return f;
  };
  const withHeaders = (headers: Record<string, string>) => route.POST(new Request("http://x/api/kpi", { method: "POST", headers, body: form() }));
  it("403 for Sec-Fetch-Site cross-site / a foreign Origin; same-origin, none and header-less requests are fine", async () => {
    expect((await withHeaders({ "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await withHeaders({ "sec-fetch-site": "same-site" })).status).toBe(403);
    expect((await withHeaders({ origin: "https://evil.example", host: "x" })).status).toBe(403);
    expect((await withHeaders({ "sec-fetch-site": "same-origin" })).status).toBe(200);
    expect((await withHeaders({ "sec-fetch-site": "none" })).status).toBe(200);
    expect((await withHeaders({ origin: "http://x", host: "x" })).status).toBe(200);
    expect((await withHeaders({})).status).toBe(200);
  });
});

describe("KPI period cap", () => {
  it("covers the whole real workbook (about 630 days) and a two-year window; beyond 800 days is invalid_range", () => {
    const q = (from: string, to: string) => parseKpiQuery((k) => ({ from, to }[k as "from" | "to"] ?? null));
    expect(q("2025-04-21", "2027-01-10")).toMatchObject({ ok: true }); // 630 days
    expect(q("2026-01-01", "2028-01-01")).toMatchObject({ ok: true }); // 730 days
    expect(q("2026-01-01", "2028-03-10")).toMatchObject({ ok: true }); // 799 days
    expect(q("2026-01-01", "2028-03-22")).toEqual({ ok: false, error: "invalid_range" }); // 811 days
  });
});
