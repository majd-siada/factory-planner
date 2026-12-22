import { describe, expect, it } from "vitest";
import { sanitizeSettings } from "@/lib/settings-validation";
import { DEFAULT_SETTINGS } from "@/lib/settings-types";

const good = {
  capacity: { lines: { 1: { shifts: 1, palletsPerShift: 20, shiftOverrides: { "2026-12-24": 2 } }, 2: { shifts: 2, palletsPerShift: null, shiftOverrides: {} } } },
  adjustments: [{ id: "a1", scope: { type: "product", id: "194101" }, mode: "percent", value: 20, from: "2026-12-21", to: "2026-12-23", reason: "promotion" }],
  shiftMoves: [{ date: "2026-12-22", productId: "194101", shift: "evening" }],
  allergenOrderOverrides: [{ date: "2026-12-22", line: 1, shift: "day", order: ["194101", "194102"] }],
};

describe("sanitizeSettings", () => {
  it("accepts a valid settings object and fills missing lines with the defaults", () => {
    const r = sanitizeSettings(good);
    expect(r.errors).toEqual([]);
    expect(r.settings.capacity.lines[1]).toEqual({ shifts: 1, palletsPerShift: 20, shiftOverrides: { "2026-12-24": 2 } });
    expect(r.settings.capacity.lines[3]).toEqual(DEFAULT_SETTINGS.capacity.lines[3]); // not sent: default
    expect(r.settings.adjustments).toEqual(good.adjustments);
  });
  it("empty / missing input is the defaults (no invented capacity numbers)", () => {
    for (const input of [undefined, null, {}]) {
      const r = sanitizeSettings(input);
      expect(r.errors).toEqual([]);
      expect(r.settings).toEqual(DEFAULT_SETTINGS);
    }
    expect(Object.values(DEFAULT_SETTINGS.capacity.lines).every((l) => l.palletsPerShift === null)).toBe(true);
  });
  it("is JSON round-trip safe (export / import)", () => {
    const first = sanitizeSettings(good).settings;
    expect(sanitizeSettings(JSON.parse(JSON.stringify(first))).settings).toEqual(first);
  });
  it.each([
    [{ capacity: { lines: { 1: { shifts: 3 } } } }, "capacity.lines.1.shifts", "invalid"],
    [{ capacity: { lines: { 1: { shifts: 1, palletsPerShift: -5 } } } }, "capacity.lines.1.palletsPerShift", "negative"],
    [{ capacity: { lines: { 1: { shifts: 1, palletsPerShift: 0 } } } }, "capacity.lines.1.palletsPerShift", "negative"],
    [{ capacity: { lines: { 1: { shifts: 1, palletsPerShift: "x" } } } }, "capacity.lines.1.palletsPerShift", "not_number"],
    [{ capacity: { lines: { 9: { shifts: 1 } } } }, "capacity.lines.9", "invalid"],
    [{ capacity: { lines: { 1: { shifts: 1, palletsPerShift: 10, shiftOverrides: { "2026-02-30": 2 } } } } }, "capacity.lines.1.shiftOverrides.2026-02-30", "bad_date"],
    [{ capacity: { lines: { 1: { shifts: 1, palletsPerShift: 10, shiftOverrides: { "2026-12-24": 3 } } } } }, "capacity.lines.1.shiftOverrides.2026-12-24", "invalid"],
    [{ adjustments: [{ ...good.adjustments[0], mode: "double" }] }, "adjustments.0.mode", "invalid"],
    [{ adjustments: [{ ...good.adjustments[0], value: "lots" }] }, "adjustments.0.value", "not_number"],
    [{ adjustments: [{ ...good.adjustments[0], value: -150 }] }, "adjustments.0.value", "range"],
    [{ adjustments: [{ ...good.adjustments[0], from: "2026-12-25", to: "2026-12-21" }] }, "adjustments.0.to", "range"],
    [{ adjustments: [{ ...good.adjustments[0], from: "soon" }] }, "adjustments.0.from", "bad_date"],
    [{ adjustments: [{ ...good.adjustments[0], id: "" }] }, "adjustments.0.id", "required"],
    [{ adjustments: [{ ...good.adjustments[0], scope: { type: "line", line: 9 } }] }, "adjustments.0.scope", "invalid"],
    [{ adjustments: [{ ...good.adjustments[0], reason: "x".repeat(81) }] }, "adjustments.0.reason", "invalid"],
    [{ adjustments: [good.adjustments[0], good.adjustments[0]] }, "adjustments.1.id", "duplicate"],
    [{ shiftMoves: [{ date: "2026-12-22", productId: "bad id!", shift: "day" }] }, "shiftMoves.0.productId", "invalid"],
    [{ shiftMoves: [{ date: "2026-12-22", productId: "1", shift: "night" }] }, "shiftMoves.0.shift", "invalid"],
    [{ allergenOrderOverrides: [{ date: "2026-12-22", line: 7, shift: "day", order: [] }] }, "allergenOrderOverrides.0.line", "invalid"],
    [{ allergenOrderOverrides: [{ date: "2026-12-22", line: 1, shift: "day", order: "1,2" }] }, "allergenOrderOverrides.0.order", "invalid"],
    [{ adjustments: "nope" }, "adjustments", "invalid"],
    ["nope", "", "invalid"],
  ])("rejects %j", (input, path, code) => {
    expect(sanitizeSettings(input).errors).toContainEqual({ path, code });
  });
  it("caps the sizes (too_many)", () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ ...good.adjustments[0], id: `a${i}` }));
    expect(sanitizeSettings({ adjustments: many }).errors).toContainEqual({ path: "adjustments", code: "too_many" });
  });
  it("hostile keys do not pollute", () => {
    const r = sanitizeSettings(JSON.parse('{"__proto__":{"x":1},"capacity":{"lines":{"__proto__":{"shifts":2}}}}'));
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(r.errors.length).toBeGreaterThanOrEqual(0);
    expect(Object.getPrototypeOf(r.settings.capacity.lines)).toBe(Object.prototype);
  });
});

describe("sanitizeSettings: repeated ids and size caps", () => {
  it("an allergen order with a repeated article number lists it once", () => {
    const r = sanitizeSettings({ allergenOrderOverrides: [{ date: "2026-12-22", line: 1, shift: "day", order: ["1", "1", "2"] }] });
    expect(r.settings.allergenOrderOverrides[0].order).toEqual(["1", "2"]);
  });
  it("caps the per-date shift overrides of a line", () => {
    const overrides: Record<string, number> = {};
    for (let i = 0; i < 801; i++) overrides[new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString().slice(0, 10)] = 2;
    expect(sanitizeSettings({ capacity: { lines: { 1: { shifts: 1, shiftOverrides: overrides } } } }).errors).toContainEqual({ path: "capacity.lines.1.shiftOverrides", code: "too_many" });
  });
});

describe("line 5 (Hinkar) has its own capacity row", () => {
  it("accepts shifts and palletsPerShift for line 5; null = not entered; defaults carry no number", () => {
    const r = sanitizeSettings({ capacity: { lines: { 5: { shifts: 2, palletsPerShift: 8, shiftOverrides: { "2026-12-24": 1 } } } } });
    expect(r.errors).toEqual([]);
    expect(r.settings.capacity.lines[5]).toEqual({ shifts: 2, palletsPerShift: 8, shiftOverrides: { "2026-12-24": 1 } });
    expect(sanitizeSettings({ capacity: { lines: { 5: { palletsPerShift: null } } } }).settings.capacity.lines[5].palletsPerShift).toBeNull();
    expect(DEFAULT_SETTINGS.capacity.lines[5]).toEqual({ shifts: 1, palletsPerShift: null, shiftOverrides: {} });
    expect(sanitizeSettings({ capacity: { lines: { 5: { palletsPerShift: -1 } } } }).errors).toContainEqual({ path: "capacity.lines.5.palletsPerShift", code: "negative" });
  });
});
