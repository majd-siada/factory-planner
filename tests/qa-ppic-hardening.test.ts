// QA: hardening after review: cross-site refusal, streamed body caps, KPI backlog and idle-day utilisation, override caps.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { computeKpis } from "@/lib/kpi";
import { sanitizeSettings } from "@/lib/settings-validation";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings-types";
import type { Cell } from "@/lib/planning";

const DAYS = ["MÅN", "TIS", "ONS", "TOR", "FRE", "LÖR", "SÖN"];
type Prod = [number, string, Cell, number[], number[]?];
function sheet(name: string, products: Prod[]) {
  const header: Cell[] = ["Artikelnr", "Artikel"];
  DAYS.forEach((d, i) => { if (i === 0) header.push("Inv. Jeeves"); if (i < 5) header.push("Ordersum."); header.push("Saldo", `Plan ${d}`, "K"); });
  const rows = products.map(([id, nm, inv, orders, plan = []]) => { const row: Cell[] = [id, nm]; DAYS.forEach((_, i) => { if (i === 0) row.push(inv); if (i < 5) row.push(0); row.push(0, plan[i] ?? 0, orders[i] ?? 0); }); return row; });
  return { name, rows: [header, ...rows] as Cell[][] };
}
const settings = (patch: (s: AppSettings) => void = () => {}): AppSettings => { const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as AppSettings; patch(s); return s; };
const q = (fromDate: string, toDate: string) => ({ fromDate, toDate });

describe("KPI: a standing backlog is counted once (the deficit that GREW)", () => {
  it("Mon orders 10 Plan 0, Tue orders 10 Plan 10: Tue's own Plan reaches Wednesday, so both days are short (2 shortages, 20 cartons)", () => {
    const w = sheet("652", [[1, "Hummus A 275gx6", 0, [10, 10, 0, 0, 0, 0, 0], [0, 10, 0, 0, 0, 0, 0]]]);
    const k = computeKpis([w], {}, settings(), q("2026-12-21", "2026-12-22"));
    expect(k.shortages.count).toBe(2);
    expect(k.notProducedCartons.total).toBe(20);
  });
  it("a backlog that keeps growing is counted at its growth: orders 10, 10, 10 with no Plan = 3 shortages, 30 cartons", () => {
    const w = sheet("652", [[1, "Hummus A 275gx6", 0, [10, 10, 10, 0, 0, 0, 0]]]);
    const k = computeKpis([w], {}, settings(), q("2026-12-21", "2026-12-23"));
    expect([k.shortages.count, k.notProducedCartons.total]).toEqual([3, 30]);
  });
  it("a day's own Plan does not clear that day: Plan 60 on day 4 reaches day 5, day 4's orders 40 are short (3 shortages, 60 cartons)", () => {
    const w = sheet("652", [[1, "Hummus A 275gx6", 0, [10, 10, 0, 40, 0, 0, 0], [0, 0, 0, 60, 0, 0, 0]]]);
    const k = computeKpis([w], {}, settings(), q("2026-12-21", "2026-12-24"));
    expect([k.shortages.count, k.notProducedCartons.total]).toEqual([3, 60]);
  });
  it("the count never exceeds the cartons ordered in the range, and totals match the per-line and per-week splits", () => {
    let seed = 3; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let t = 0; t < 200; t++) {
      const orders = Array.from({ length: 7 }, () => (rnd(3) === 0 ? 0 : rnd(100))), plan = Array.from({ length: 7 }, () => (rnd(3) === 0 ? rnd(150) : 0));
      const w = sheet("652", [[1, "Hummus A 275gx6", rnd(80), orders, plan]]);
      const k = computeKpis([w], {}, settings(), q("2026-12-21", "2026-12-27"));
      const ctx = JSON.stringify({ orders, plan });
      expect(k.notProducedCartons.total, ctx).toBeLessThanOrEqual(orders.reduce((a, b) => a + b, 0));
      expect(Object.values(k.notProducedCartons.byLine).reduce((a, b) => a + b, 0), ctx).toBe(k.notProducedCartons.total);
      expect(Object.values(k.notProducedCartons.byWeek).reduce((a, b) => a + b, 0), ctx).toBe(k.notProducedCartons.total);
      expect(k.shortages.rows.reduce((a, r) => a + r.unmet, 0), ctx).toBe(k.notProducedCartons.total);
      expect(k.shortages.count, ctx).toBe(k.shortages.rows.length);
    }
  });
});

describe("KPI utilisation counts idle days when capacity is entered", () => {
  const w = sheet("652", [[1, "Hummus A 275gx6", 0, [100, 0, 0, 0, 0, 0, 0], [100, 0, 0, 0, 0, 0, 0]]]);
  const reg = { "1": { cartonCount: 100 } };
  const cap = settings((s) => { s.capacity.lines[1] = { shifts: 1, palletsPerShift: 4, shiftOverrides: {} }; });
  it("1-day range: 1 of 4 pallets = 25.0% (unchanged)", () => {
    const u = computeKpis([w], reg, cap, q("2026-12-21", "2026-12-21")).utilisation;
    expect(u.byLine["1"]).toEqual({ pallets: 1, capacityPallets: 4, pct: 25 });
  });
  it("7-day range: every date has a row for line 1, pallets 0 on idle days, the % is pallets / (days x capacity)", () => {
    const u = computeKpis([w], reg, cap, q("2026-12-21", "2026-12-27")).utilisation;
    expect(u.byDate.filter((r) => r.line === 1)).toHaveLength(7);
    expect(u.byDate.filter((r) => r.line === 1 && r.pallets === 0)).toHaveLength(6);
    expect(u.byLine["1"]).toEqual({ pallets: 1, capacityPallets: 28, pct: 3.6 });
  });
  it("a per-date override counts in the denominator; lines without entered capacity get no idle rows and a null percent", () => {
    const o = settings((s) => { s.capacity.lines[1] = { shifts: 1, palletsPerShift: 4, shiftOverrides: { "2026-12-22": 2 } }; });
    const u = computeKpis([w], reg, o, q("2026-12-21", "2026-12-22")).utilisation;
    expect(u.byLine["1"].capacityPallets).toBe(12);
    const none = computeKpis([w], reg, settings(), q("2026-12-21", "2026-12-27")).utilisation;
    expect(none.byDate).toEqual([{ date: "2026-12-21", line: 1, pallets: 1, capacityPallets: null, pct: null }]);
    expect(none.byLine["1"].pct).toBeNull();
  });
  it("Hinkar (line 5) has its OWN capacity: a row for every date of the range, idle days 0 pallets", () => {
    const h = sheet("652", [[3, "Hinkar Hummus 5kg", 0, [0, 0, 0, 0, 0, 0, 0], [50, 0, 0, 0, 0, 0, 0]]]);
    const s = settings((st) => { st.capacity.lines[5] = { shifts: 1, palletsPerShift: 10, shiftOverrides: {} }; });
    const h5 = computeKpis([h], { "3": { cartonCount: 50 } }, s, q("2026-12-21", "2026-12-27")).utilisation.byDate.filter((r) => r.line === 5);
    expect(h5).toHaveLength(7);
    expect(h5[0]).toEqual({ date: "2026-12-21", line: 5, pallets: 1, capacityPallets: 10, pct: 10 });
    expect(h5.slice(1).every((r) => r.pallets === 0 && r.capacityPallets === 10 && r.pct === 0)).toBe(true);
  });
  it("a 400-day range with capacity entered stays fast and bounded (about 400 rows per line, not unbounded)", () => {
    const t = Date.now();
    const u = computeKpis([w], reg, cap, q("2026-01-01", "2027-02-04")).utilisation;
    expect(Date.now() - t).toBeLessThan(5000);
    expect(u.byDate.length).toBeLessThanOrEqual(400 * 5);
  });
});

describe("settings caps", () => {
  it("shiftOverrides: up to 800 dates per line; more is refused as too_many; duplicates in allergen order are removed", () => {
    const mk = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10), 2]));
    expect(sanitizeSettings({ capacity: { lines: { 1: { shiftOverrides: mk(800) } } } }).errors).toEqual([]);
    expect(sanitizeSettings({ capacity: { lines: { 1: { shiftOverrides: mk(801) } } } }).errors.map((e) => e.code)).toContain("too_many");
    const r = sanitizeSettings({ allergenOrderOverrides: [{ date: "2026-12-22", line: 1, shift: "day", order: ["1", "1", "2", "1"] }] });
    expect(r.settings.allergenOrderOverrides[0].order).toEqual(["1", "2"]);
  });
});

describe("cross-site refusal and body caps on the upload routes", () => {
  const sample = () => new File([new Uint8Array(readFileSync("data/sample-orders.xlsx"))], "orders.xlsx");
  const form = (extra: Record<string, string | File> = {}) => { const f = new FormData(); f.set("file", sample()); f.set("from", "2026-12-14"); f.set("to", "2026-12-27"); f.set("date", "2026-12-22"); for (const [k, v] of Object.entries(extra)) f.set(k, v); return f; };
  const kpi = async (headers: Record<string, string>, body: FormData = form()) => (await import("@/app/api/kpi/route")).POST(new Request("http://localhost/api/kpi", { method: "POST", headers, body }));
  const trial = async (headers: Record<string, string>, body: FormData = form()) => { process.env.TRIAL_MODE = "1"; try { return await (await import("@/app/api/trial/plan/route")).POST(new Request("http://localhost/api/trial/plan", { method: "POST", headers, body })); } finally { delete process.env.TRIAL_MODE; } };
  it("no Sec-Fetch-Site and no Origin (curl, tests, server-to-server) is allowed", async () => {
    expect((await kpi({})).status).toBe(200);
    expect((await trial({})).status).toBe(200);
  });
  it("same-origin browser requests are allowed", async () => {
    expect((await kpi({ "sec-fetch-site": "same-origin" })).status).toBe(200);
    expect((await kpi({ origin: "http://localhost" })).status).toBe(200);
    expect((await trial({ "sec-fetch-site": "same-origin" })).status).toBe(200);
  });
  it("cross-site, same-site (another subdomain) and foreign Origin are refused with 403 cross_site, before any work", async () => {
    for (const h of [{ "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { origin: "https://evil.example" }, { origin: "http://localhost.evil.example" }, { origin: "null" }] as Record<string, string>[]) {
      for (const call of [kpi, trial]) {
        const r = await call(h);
        expect([r.status, ((await r.json()) as { error: string }).error], JSON.stringify(h)).toEqual([403, "cross_site"]);
      }
    }
  });
  it("an oversized settings or register string is refused (over 1 MB), never a 500", async () => {
    for (const k of ["settings", "register"]) {
      const r = await kpi({}, form({ [k]: "x".repeat(1_100_000) }));
      expect([400, 413, 422], k).toContain(r.status);
    }
  });
  it("an upload over the cap is refused with 413/400, not buffered into a 500", async () => {
    const big = new File([new Uint8Array(6 * 1024 * 1024)], "big.xlsx");
    const r = await kpi({}, form({ file: big }));
    expect([400, 413]).toContain(r.status);
  });
  it("the stateless JSON routes read the body as a stream and refuse a chunked body over 1 MB", async () => {
    const { readJsonBody } = await import("@/lib/http");
    const big = new Request("http://x/", { method: "POST", headers: { "content-type": "application/json" }, body: new ReadableStream({ start(c) { const chunk = new TextEncoder().encode("a".repeat(100_000)); for (let i = 0; i < 12; i++) c.enqueue(chunk); c.close(); } }), duplex: "half" } as RequestInit);
    const r = await readJsonBody(big);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.response.status).toBe(413);
  });
});
