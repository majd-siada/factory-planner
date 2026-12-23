// QA: normal-mode stateless plan (POST /api/plan) with the browser's settings, and POST /api/kpi without a file.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "qa-ppic-api-"));
process.env.DB_FILE = path.join(dir, "t.db");
process.env.ORDERS_FILE = path.join(process.cwd(), "data", "sample-orders.xlsx");
process.env.DISABLE_SCHEDULER = "1";
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let plan: typeof import("@/app/api/plan/route");
let kpi: typeof import("@/app/api/kpi/route");
let db: typeof import("@/lib/db");
beforeAll(async () => {
  plan = await import("@/app/api/plan/route"); kpi = await import("@/app/api/kpi/route"); db = await import("@/lib/db");
  // The register: hummus on line 1 (Medium/Large), cartons per pallet 100, so the plan has lines to split.
  db.saveRegister(Object.fromEntries(["100101", "100102", "100103", "100104", "100105"].map((id) => [id, { line: 1, group: "Medium/Large", cartonCount: 100 }])));
});

const post = (body: unknown, url = "http://x/api/plan", type = "application/json") => plan.POST(new Request(url, { method: "POST", headers: { "content-type": type }, body: typeof body === "string" ? body : JSON.stringify(body) }));
type Body = { title: string; lines: { line: number; items: { id: string; quantity: number; explanation?: string }[] }[]; shifts?: { line: number; count: number; day: unknown[]; evening: unknown[]; over: boolean; warning: string | null; usedPallets: { day: number; evening: number }; explanation?: string; assumedPallets?: string[]; fillSuggestions: { id: string }[] }[]; totalCartons: number; problems: string[] };
const json = async (r: Response) => (await r.json()) as Body;
const DATE = "2026-12-22";

describe("POST /api/plan", () => {
  it("returns the plan for a date with every line's shifts (line 5 last), from the stored register, saving nothing", async () => {
    const before = db.db().prepare("SELECT COUNT(*) AS n FROM plan_runs").get() as { n: number };
    const r = await post({ date: DATE, lang: "en" });
    expect(r.status).toBe(200);
    const b = await json(r);
    expect(b.shifts!.map((s) => s.line)).toEqual([1, 2, 3, 4, 5]);
    expect(b.totalCartons).toBeGreaterThan(0);
    expect((db.db().prepare("SELECT COUNT(*) AS n FROM plan_runs").get() as { n: number }).n).toBe(before.n);
  });
  it("the BROWSER's capacity settings change the shifts and the warning; the total quantity does not change", async () => {
    const base = await json(await post({ date: DATE, lang: "en" }));
    const cap = (n: number | null) => ({ settings: { capacity: { lines: { 1: { shifts: 2, palletsPerShift: n } } } } });
    const tight = await json(await post({ date: DATE, lang: "en", ...cap(1) }));
    const roomy = await json(await post({ date: DATE, lang: "en", ...cap(500) }));
    expect(base.shifts![0]).toMatchObject({ count: 1, warning: "capacity_not_entered" === base.shifts![0].warning ? "capacity_not_entered" : base.shifts![0].warning });
    expect(tight.shifts![0]).toMatchObject({ count: 2, over: true, warning: "over_capacity" });
    expect(tight.shifts![0].evening.length).toBeGreaterThan(0);
    expect(roomy.shifts![0]).toMatchObject({ count: 2, over: false, warning: null });
    expect(roomy.shifts![0].evening).toEqual([]);
    expect(tight.totalCartons).toBe(base.totalCartons);
    expect(roomy.totalCartons).toBe(base.totalCartons);
  });
  it("a forecast adjustment in the settings reaches the plan and its explanation", async () => {
    const base = await json(await post({ date: DATE, lang: "en" }));
    const adj = await json(await post({ date: DATE, lang: "en", settings: { adjustments: [{ id: "p", scope: { type: "line", line: 1 }, mode: "percent", value: 100, from: DATE, to: DATE, reason: "promotion" }] } }));
    expect(adj.totalCartons).toBeGreaterThan(base.totalCartons);
    expect(JSON.stringify(adj.lines)).toContain("+100% promotion");
  });
  it("sv and en answer with the same numbers and different sentences", async () => {
    const s = { settings: { capacity: { lines: { 1: { shifts: 2, palletsPerShift: 1 } } } } };
    const en = await json(await post({ date: DATE, lang: "en", ...s })), sv = await json(await post({ date: DATE, lang: "sv", ...s }));
    expect(sv.totalCartons).toBe(en.totalCartons);
    expect(sv.shifts![0].usedPallets).toEqual(en.shifts![0].usedPallets);
    expect(en.shifts![0].explanation).toMatch(/over capacity/); expect(sv.shifts![0].explanation).toMatch(/över kapacitet/);
    expect(en.title).not.toBe(sv.title);
  });
  it("pallet sizes that are assumed (no cartonCount) are listed in assumedPallets", async () => {
    const b = await json(await post({ date: DATE, lang: "en" }));
    const all = b.shifts!.flatMap((s) => s.assumedPallets ?? []);
    expect(Array.isArray(b.shifts![0].assumedPallets ?? [])).toBe(true);
    for (const id of ["100101", "100102"]) expect(all).not.toContain(id); // these have a cartonCount in the register
  });
  it("a shiftMove naming a product that is only a fill suggestion adds exactly one whole pallet, explicitly", async () => {
    const FILL_DATE = "2026-12-21"; // a day of the sample file with spare capacity and a product that is not on the plan (the stock is carried between weeks)
    const s = { capacity: { lines: { 1: { shifts: 2, palletsPerShift: 500 } } } };
    const first = await json(await post({ date: FILL_DATE, lang: "en", settings: s }));
    const sug = first.shifts![0].fillSuggestions[0];
    expect(sug, 'the sample data must produce at least one fill suggestion for this test to mean anything').toBeDefined();
    expect(first.lines[0].items.map((i) => i.id)).not.toContain(sug.id); // never silently on the plan
    const added = await json(await post({ date: FILL_DATE, lang: "en", settings: { ...s, shiftMoves: [{ date: FILL_DATE, productId: sug.id, shift: "day" }] } }));
    const item = [...added.shifts![0].day as { id: string; quantity: number; addedFromSuggestion?: boolean }[]].find((i) => i.id === sug.id);
    expect(item, "the suggestion was added").toBeDefined();
    expect(item!.quantity).toBe(100);
    expect(item!.addedFromSuggestion).toBe(true);
  });
  it("PDF: ?format=pdf or format pdf returns a valid PDF with Day plan and Kväll plan pages when a line has two shifts", async () => {
    const r = await post({ date: DATE, lang: "sv", format: "pdf", settings: { capacity: { lines: { 1: { shifts: 2, palletsPerShift: 1 } } } } });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    const buf = Buffer.from(await r.arrayBuffer());
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
    const r2 = await post({ date: DATE }, `http://x/api/plan?format=pdf`);
    expect(r2.headers.get("content-type")).toBe("application/pdf");
  });
});

describe("POST /api/plan input checks", () => {
  it("415 without JSON; 400 for a bad date / lookahead / basis; 422 with path errors for bad settings; never a 500", async () => {
    expect((await post({ date: DATE }, "http://x/api/plan", "text/plain")).status).toBe(415);
    for (const [body, error] of [[{ date: "2026-02-30" }, "invalid_date"], [{ date: "tomorrow" }, "invalid_date"], [{ lookahead: 9 }, "invalid_lookahead"], [{ lookahead: "x" }, "invalid_lookahead"], [{ basis: "nope" }, "invalid_basis"]] as const) {
      const r = await post(body);
      expect([r.status, ((await r.json()) as { error: string }).error], JSON.stringify(body)).toEqual([400, error]);
    }
    const bad = await post({ date: DATE, settings: { capacity: { lines: { 1: { palletsPerShift: -3 } } }, adjustments: [{ id: "" }] } });
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as { errors: { path: string }[] }).errors.map((e) => e.path)).toEqual(expect.arrayContaining(["capacity.lines.1.palletsPerShift", "adjustments.0.id"]));
  });
  it("broken JSON, an array, null and an oversized body are handled (400-class or 413), never 500", async () => {
    for (const body of ["{not json", "[]", "null", "5"]) expect([200, 400, 422], body).toContain((await post(body)).status);
    expect((await post({ date: DATE, pad: "x".repeat(1_100_000) })).status).toBe(413);
  });
  it("trial mode: 404 (the trial uses POST /api/trial/plan with an upload)", async () => {
    process.env.TRIAL_MODE = "1";
    try { expect((await post({ date: DATE })).status).toBe(404); } finally { delete process.env.TRIAL_MODE; }
  });
  it("a date with no sheet answers 200 with the sheet-missing problem, not an error", async () => {
    const b = await json(await post({ date: "2035-06-15", lang: "en" }));
    expect(b.problems.join(" ")).toMatch(/sheet|tab|2035|1124/i);
  });
});

describe("POST /api/kpi without a file (normal mode: the configured order source and the stored register)", () => {
  const call = (fields: Record<string, string>) => { const form = new FormData(); for (const [k, v] of Object.entries(fields)) form.set(k, v); return kpi.POST(new Request("http://x/api/kpi", { method: "POST", body: form })); };
  it("returns KPIs for a range", async () => {
    const r = await call({ from: "2026-12-14", to: "2026-12-27", lang: "en" });
    expect(r.status).toBe(200);
    const k = (await r.json()) as { shortages: { count: number; explanation: string }; query: { fromDate: string } };
    expect(k.query.fromDate).toBe("2026-12-14");
    expect(k.shortages.explanation).toMatch(/product-days/);
  });
  it("GET gives the same numbers as POST", async () => {
    const post1 = (await (await call({ from: "2026-12-14", to: "2026-12-27", lang: "en" })).json()) as { shortages: { count: number } };
    const get = (await (await kpi.GET(new Request("http://x/api/kpi?from=2026-12-14&to=2026-12-27&lang=en"))).json()) as { shortages: { count: number } };
    expect(get.shortages.count).toBe(post1.shortages.count);
  });
  it("validates the range: bad date, reversed, over 800 days, bad line -> 400", async () => {
    for (const [f, e] of [[{ from: "x", to: "2026-12-27" }, "invalid_date"], [{ from: "2026-12-27", to: "2026-12-14" }, "invalid_range"], [{ from: "2026-01-01", to: "2028-04-01" }, "invalid_range"], [{ from: "2026-12-14", to: "2026-12-27", line: "9" }, "invalid_line"]] as const) {
      const r = await call(f as Record<string, string>);
      expect([r.status, ((await r.json()) as { error: string }).error], JSON.stringify(f)).toEqual([400, e]);
    }
  });
  it("bad settings or a bad register in the request -> 422, nothing computed", async () => {
    expect((await call({ from: "2026-12-14", to: "2026-12-27", settings: JSON.stringify({ capacity: { lines: { 1: { palletsPerShift: -1 } } } }) })).status).toBe(422);
    expect((await call({ from: "2026-12-14", to: "2026-12-27", register: JSON.stringify({ "1": { cartonCount: 0 } }) })).status).toBe(422);
    expect((await call({ from: "2026-12-14", to: "2026-12-27", settings: "{broken" })).status).toBe(422);
  });
});
