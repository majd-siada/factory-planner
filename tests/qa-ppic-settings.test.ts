// QA: AppSettings validation, export/import round trip and the stateless validate route.
import { describe, expect, it } from "vitest";
import { sanitizeSettings } from "@/lib/settings-validation";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings-types";

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const paths = (input: unknown) => sanitizeSettings(input).errors.map((e) => `${e.path}:${e.code}`);
const good = (): AppSettings => ({
  capacity: { lines: { ...clone(DEFAULT_SETTINGS.capacity.lines), 1: { shifts: 2, palletsPerShift: 18, shiftOverrides: { "2026-12-24": 1 } } } },
  adjustments: [
    { id: "a1", scope: { type: "product", id: "100101" }, mode: "percent", value: 20, from: "2026-12-21", to: "2026-12-28", reason: "promotion" },
    { id: "a2", scope: { type: "line", line: 2 }, mode: "absolute", value: -50, from: "2026-12-24", to: "2026-12-26", reason: "holiday" },
  ],
  shiftMoves: [{ date: "2026-12-22", productId: "100101", shift: "evening" }],
  allergenOrderOverrides: [{ date: "2026-12-22", line: 1, shift: "day", order: ["100102", "100101"] }],
});

describe("export / import round trip", () => {
  it("valid settings survive JSON.stringify -> JSON.parse -> sanitize unchanged, with no errors", () => {
    const s = good();
    const r = sanitizeSettings(JSON.parse(JSON.stringify(s)));
    expect(r.errors).toEqual([]);
    expect(r.settings).toEqual(s);
  });
  it("defaults round trip, and null / undefined give the defaults without errors", () => {
    expect(sanitizeSettings(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)))).toEqual({ settings: DEFAULT_SETTINGS, errors: [] });
    expect(sanitizeSettings(undefined)).toEqual({ settings: DEFAULT_SETTINGS, errors: [] });
    expect(sanitizeSettings(null)).toEqual({ settings: DEFAULT_SETTINGS, errors: [] });
    expect(sanitizeSettings({}).errors).toEqual([]);
  });
  it("sanitising is idempotent", () => {
    const once = sanitizeSettings(good()).settings;
    expect(sanitizeSettings(once).settings).toEqual(once);
  });
  it("an import carries the adjustments with their reasons (they are removable by id)", () => {
    const r = sanitizeSettings(good()).settings;
    expect(r.adjustments.map((a) => [a.id, a.reason])).toEqual([["a1", "promotion"], ["a2", "holiday"]]);
    expect(r.adjustments.filter((a) => a.id !== "a1").map((a) => a.id)).toEqual(["a2"]);
  });
});

describe("capacity validation: nothing invented, nothing silently accepted", () => {
  const withLine = (l: unknown) => ({ capacity: { lines: { 1: l } } });
  it("palletsPerShift: null/absent stays null; positive number ok; 0, negative, text, NaN, huge are rejected with a path", () => {
    expect(sanitizeSettings(withLine({ palletsPerShift: null })).settings.capacity.lines[1].palletsPerShift).toBeNull();
    expect(sanitizeSettings(withLine({})).settings.capacity.lines[1].palletsPerShift).toBeNull();
    expect(sanitizeSettings(withLine({ palletsPerShift: 18 })).settings.capacity.lines[1].palletsPerShift).toBe(18);
    for (const v of [0, -3, "18", NaN, Infinity, 10_001, true, {}]) expect(paths(withLine({ palletsPerShift: v })), String(v)).toEqual([expect.stringContaining("capacity.lines.1.palletsPerShift")]);
  });
  it("an invalid capacity cell never turns into a number: it stays null", () => {
    expect(sanitizeSettings(withLine({ palletsPerShift: "18" })).settings.capacity.lines[1].palletsPerShift).toBeNull();
  });
  it("shifts must be 1 or 2; overrides need real dates and 1|2", () => {
    for (const v of [0, 3, "2", null, 1.5]) expect(paths(withLine({ shifts: v })).length, String(v)).toBe(1);
    expect(paths(withLine({ shiftOverrides: { "2026-02-30": 2 } }))).toEqual(["capacity.lines.1.shiftOverrides.2026-02-30:bad_date"]);
    expect(paths(withLine({ shiftOverrides: { "2026-12-24": 3 } }))).toEqual(["capacity.lines.1.shiftOverrides.2026-12-24:invalid"]);
    expect(sanitizeSettings(withLine({ shiftOverrides: { "2026-12-24": 2 } })).settings.capacity.lines[1].shiftOverrides).toEqual({ "2026-12-24": 2 });
  });
  it("unknown lines (0, 6, 'x') and wrong containers are rejected", () => {
    for (const k of ["0", "6", "x", "__proto__"]) expect(paths({ capacity: { lines: { [k]: { shifts: 1 } } } }).length, k).toBeGreaterThan(0);
    for (const v of ["x", 5, [], { lines: [] }]) expect(paths({ capacity: v }).length, JSON.stringify(v)).toBeGreaterThan(0);
  });
  it("line 5 (Hinkar) is a valid capacity key", () => expect(paths({ capacity: { lines: { 5: { shifts: 1, palletsPerShift: null } } } })).toEqual([]));
});

describe("adjustment validation", () => {
  const adj = (o: Record<string, unknown>) => ({ adjustments: [{ ...good().adjustments[0], ...o }] });
  it("each bad field is reported with its own path and code, and a bad adjustment is not kept", () => {
    expect(paths(adj({ id: "" }))).toEqual(["adjustments.0.id:required"]);
    expect(paths(adj({ mode: "pct" }))).toEqual(["adjustments.0.mode:invalid"]);
    expect(paths(adj({ value: "20" }))).toEqual(["adjustments.0.value:not_number"]);
    expect(paths(adj({ value: -101 }))).toEqual(["adjustments.0.value:range"]);
    expect(paths(adj({ value: 1001 }))).toEqual(["adjustments.0.value:range"]);
    expect(paths(adj({ from: "2026-13-01" }))).toEqual(["adjustments.0.from:bad_date"]);
    expect(paths(adj({ from: "2026-12-30", to: "2026-12-21" }))).toEqual(["adjustments.0.to:range"]);
    expect(paths(adj({ scope: { type: "line", line: 9 } }))).toEqual(["adjustments.0.scope:invalid"]);
    expect(paths(adj({ scope: { type: "product", id: "a b" } }))).toEqual(["adjustments.0.scope:invalid"]);
    expect(paths(adj({ reason: "x".repeat(81) }))).toEqual(["adjustments.0.reason:invalid"]);
    expect(sanitizeSettings(adj({ value: "20" })).settings.adjustments).toEqual([]);
  });
  it("absolute adjustments may be negative; percent is bounded at -100..1000; a one-day range (from = to) is valid", () => {
    expect(paths(adj({ mode: "absolute", value: -500 }))).toEqual([]);
    expect(paths(adj({ value: -100 }))).toEqual([]);
    expect(paths(adj({ from: "2026-12-22", to: "2026-12-22" }))).toEqual([]);
  });
  it("duplicate ids are rejected; a missing reason becomes empty text", () => {
    const a = good().adjustments[0];
    expect(paths({ adjustments: [a, { ...a }] })).toEqual(["adjustments.1.id:duplicate"]);
    const { reason: _r, ...noReason } = a;
    expect(sanitizeSettings({ adjustments: [noReason] }).settings.adjustments[0].reason).toBe("");
  });
  it("too many adjustments are refused as a whole", () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ ...good().adjustments[0], id: `a${i}` }));
    expect(paths({ adjustments: many })).toEqual(["adjustments:too_many"]);
  });
});

describe("moves and allergen orders", () => {
  it("shiftMoves: bad date / product / shift rejected; good kept", () => {
    expect(paths({ shiftMoves: [{ date: "2026-02-30", productId: "1", shift: "day" }, { date: "2026-12-22", productId: "a b", shift: "day" }, { date: "2026-12-22", productId: "1", shift: "night" }] }).length).toBe(3);
    expect(sanitizeSettings({ shiftMoves: [{ date: "2026-12-22", productId: "1", shift: "day" }] }).settings.shiftMoves).toHaveLength(1);
  });
  it("allergenOrderOverrides: bad line/shift/order rejected, article ids only", () => {
    const o = (x: Record<string, unknown>) => ({ allergenOrderOverrides: [{ date: "2026-12-22", line: 1, shift: "day", order: ["1"], ...x }] });
    expect(paths(o({ line: 7 })).length).toBe(1);
    expect(paths(o({ shift: "x" })).length).toBe(1);
    expect(paths(o({ order: ["1", 2] })).length).toBe(1);
    expect(paths(o({ order: ["<script>"] })).length).toBe(1);
    expect(paths(o({}))).toEqual([]);
  });
});

describe("hostile input", () => {
  it("non-objects at the top level are rejected", () => { for (const v of ["x", 5, true, [], [{}]]) expect(paths(v), JSON.stringify(v)).toEqual([":invalid"]); });
  it("__proto__ / constructor keys do not pollute anything and are ignored or rejected", () => {
    const evil = JSON.parse('{"__proto__":{"polluted":1},"capacity":{"__proto__":{"polluted":2},"lines":{"__proto__":{"shifts":2}}},"adjustments":[{"__proto__":{"polluted":3}}]}');
    sanitizeSettings(evil);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((DEFAULT_SETTINGS as unknown as Record<string, unknown>).polluted).toBeUndefined();
  });
  it("the result never aliases the defaults: editing the returned settings leaves DEFAULT_SETTINGS alone", () => {
    const r = sanitizeSettings(undefined).settings;
    r.capacity.lines[1].palletsPerShift = 99; r.adjustments.push(good().adjustments[0]);
    expect(DEFAULT_SETTINGS.capacity.lines[1].palletsPerShift).toBeNull();
    expect(DEFAULT_SETTINGS.adjustments).toEqual([]);
  });
});

describe("POST /api/settings/validate", () => {
  const call = async (body: unknown, type = "application/json", raw = false) => {
    const route = await import("@/app/api/settings/validate/route");
    return route.POST(new Request("http://x/api/settings/validate", { method: "POST", headers: { "content-type": type }, body: raw ? (body as string) : JSON.stringify(body) }));
  };
  it("200 with the cleaned settings for valid input; the defaults for an empty body", async () => {
    const r = await call({ settings: good() });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { settings: AppSettings }).settings).toEqual(good());
    expect(((await (await call({})).json()) as { settings: AppSettings }).settings).toEqual(DEFAULT_SETTINGS);
  });
  it("422 lists every error with its path and saves nothing (stateless)", async () => {
    const r = await call({ settings: { capacity: { lines: { 1: { palletsPerShift: -1 } } }, adjustments: [{ id: "" }] } });
    expect(r.status).toBe(422);
    const errs = ((await r.json()) as { errors: { path: string; code: string }[] }).errors;
    expect(errs.map((e) => e.path)).toEqual(expect.arrayContaining(["capacity.lines.1.palletsPerShift", "adjustments.0.id"]));
  });
  it("415 without a JSON content type, 413 for an oversized body; never a 500", async () => {
    expect((await call({ settings: {} }, "text/plain")).status).toBe(415);
    expect((await call({ settings: {}, pad: "x".repeat(1_100_000) })).status).toBe(413);
  });
  it.fails("BUG (low-medium) (remove .fails when fixed): a body that is not valid JSON is rejected (400/422), not answered 200 with the DEFAULT settings", async () => {
    // A corrupted import file would otherwise come back as 'valid defaults' and could overwrite the planner's saved settings.
    expect([400, 422]).toContain((await call("{not json", "application/json", true)).status);
  });
  it.fails("BUG (low-medium) (remove .fails when fixed): a body without a `settings` key is rejected, not answered with the defaults", async () => {
    expect([400, 422]).toContain((await call({ setting: {} })).status);
  });
  it("works with a null / array / string settings value without throwing", async () => {
    for (const settings of [null, [], "x", 5]) expect([200, 422]).toContain((await call({ settings })).status);
  });
});
