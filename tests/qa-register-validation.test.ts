// QA: edge cases for the shared register validators (client and API use the same module).
import { describe, expect, it } from "vitest";
import { validateCell, validateRows, MAX_REGISTER_ROWS } from "@/lib/register-validation";

const code = (f: Parameters<typeof validateCell>[0], v: unknown) => { const r = validateCell(f, v); return r.ok ? "ok" : r.code; };
const val = (f: Parameters<typeof validateCell>[0], v: unknown) => { const r = validateCell(f, v); return r.ok ? r.value : `ERR:${r.code}`; };

describe("name: digits allowed (seeded names keep the full sheet name)", () => {
  it.each([["Hummus Original 275gx6", "Hummus Original 275gx6"], ["Falafel 2kgx2", "Falafel 2kgx2"], ["  Burgare 18x90g  ", "Burgare 18x90g"]])("%j is stored as %j", (v, out) => expect(val("name", v)).toBe(out));
  it("empty after trim is required; exactly 120 chars is fine, 121 is not", () => {
    expect(code("name", " \t\n ")).toBe("required");
    expect(code("name", "a".repeat(120))).toBe("ok");
    expect(code("name", "1".repeat(121))).toBe("invalid");
  });
});

describe("name: general", () => {
  it.each([["Hummus 275g", "ok"], ["1", "ok"], ["Hummus2", "ok"], ["", "required"], ["   ", "required"], [undefined, "required"], [null, "required"]])("%j -> %s", (v, c) => expect(code("name", v)).toBe(c));
  it("accepts Swedish letters and punctuation", () => expect(val("name", "  Aubergineröra, stark  ")).toBe("Aubergineröra, stark"));
  it("a number typed into the name is accepted as text", () => expect(code("name", 275)).toBe("ok"));
  it("rejects too long names", () => expect(code("name", "a".repeat(121))).toBe("invalid"));
  it("BUG: rejects non-string input such as an object or array instead of storing '[object Object]'", () => {
    expect(code("name", { a: 1 })).not.toBe("ok");
    expect(code("name", ["x"])).not.toBe("ok");
  });
});

describe("id: digits only", () => {
  it.each([["194101", "ok"], ["0123", "ok"], ["12a", "id_not_digits"], ["a", "id_not_digits"], ["1 2", "id_not_digits"], ["1-2", "id_not_digits"], ["-1", "id_not_digits"], ["1.5", "id_not_digits"], ["", "required"], [null, "required"], ["１２３", "id_not_digits"]])("%j -> %s", (v, c) => expect(code("id", v)).toBe(c));
  it("keeps leading zeros (it is an article number, not a quantity)", () => expect(val("id", "0123")).toBe("0123"));
  it("trims", () => expect(val("id", " 55 ")).toBe("55"));
  it("accepts a numeric cell from Excel", () => expect(val("id", 194101)).toBe("194101"));
  it("rejects a 31-digit id", () => expect(code("id", "1".repeat(31))).toBe("id_not_digits"));
  it("BUG: rejects an array/object id instead of coercing ['1'] to '1'", () => expect(code("id", ["1"])).not.toBe("ok"));
});

describe("cartonCount: non-negative whole", () => {
  it.each([[0, "not_positive"], ["0", "not_positive"], ["0.0", "not_positive"], ["-0", "not_positive"], [5, "ok"], ["5", "ok"], ["1 200", "ok"], ["2.0", "ok"], [2.5, "not_whole"], ["2,5", "not_whole"], [-1, "not_positive"], ["-3", "not_positive"], ["abc", "not_whole"], ["1e3", "not_whole"], [NaN, "not_whole"], [Infinity, "not_whole"], [true, "not_whole"], [10_000_001, "not_whole"]])("%j -> %s", (v, c) => expect(code("cartonCount", v)).toBe(c));
  it("empty clears the cell (optional)", () => { expect(val("cartonCount", "")).toBeUndefined(); expect(val("cartonCount", null)).toBeUndefined(); });
  it("normalises the string to a number", () => expect(val("cartonCount", "144")).toBe(144));
  it("BUG (low): does not store negative zero", () => expect(Object.is(val("cartonCount", "-0"), -0)).toBe(false));
});

describe("reserve: non-negative number (decimals allowed)", () => {
  it.each([[0, "ok"], [12.5, "ok"], ["12,5", "ok"], ["1 000", "ok"], [-0.1, "negative"], ["-5", "negative"], ["x", "not_number"], [NaN, "not_number"], [Infinity, "not_number"], ["Infinity", "not_number"], [true, "not_number"], [1e9, "not_number"]])("%j -> %s", (v, c) => expect(code("reserve", v)).toBe(c));
  it("empty clears", () => expect(val("reserve", "  ")).toBeUndefined());
  it("comma decimal becomes a number", () => expect(val("reserve", "12,5")).toBe(12.5));
});

describe("other cells", () => {
  it("line accepts 1-5 only (5 = Hinkar)", () => { for (const v of [1, 2, 3, 4, 5, "3"]) expect(code("line", v)).toBe("ok"); for (const v of [0, 6, 1.5, "x"]) expect(code("line", v)).toBe("invalid"); });
  it("flexible accepts booleans", () => { expect(val("flexible", "true")).toBe(true); expect(val("flexible", false)).toBe(false); expect(code("flexible", "yes")).toBe("invalid"); });
  it("kgPerCarton must be positive", () => { expect(code("kgPerCarton", 1.65)).toBe("ok"); expect(code("kgPerCarton", 0)).not.toBe("ok"); expect(code("kgPerCarton", -1)).not.toBe("ok"); });
  it("group is free text, trimmed, max 60", () => { expect(val("group", " Small ")).toBe("Small"); expect(code("group", "x".repeat(61))).toBe("invalid"); });
});

describe("validateRows (API: PUT /api/register body)", () => {
  const ok = { id: "1", name: "Hummus" };
  it("accepts a valid register and returns cleaned rows", () => {
    const r = validateRows([{ ...ok, cartonCount: "10", reserve: "2,5", line: "1", group: " Small " }]);
    expect(r.errors).toEqual([]);
    expect(r.rows[0]).toMatchObject({ id: "1", cartonCount: 10, reserve: 2.5, line: 1, group: "Small" });
  });
  it("reports every error with row id and field, saves nothing", () => {
    const r = validateRows([{ id: "1", name: "Fine2", cartonCount: -1 }, { id: "x", name: "Fine", reserve: "abc" }]);
    expect(r.rows).toEqual([]);
    expect(r.errors).toEqual(expect.arrayContaining([
      { id: "1", field: "cartonCount", code: "not_positive" },
      { id: "x", field: "id", code: "id_not_digits" }, { id: "x", field: "reserve", code: "not_number" },
    ]));
  });
  it("rejects duplicate ids even when written differently", () => {
    const r = validateRows([{ id: "1", name: "A" }, { id: " 1 ", name: "B" }]);
    expect(r.errors).toContainEqual({ id: "1", field: "id", code: "invalid" });
  });
  it("rejects non-array, non-object rows and oversized registers", () => {
    for (const bad of [null, {}, "x", 5, [null], [[]], ["a"]]) expect(validateRows(bad).errors.length, JSON.stringify(bad)).toBeGreaterThan(0);
    expect(validateRows(Array.from({ length: MAX_REGISTER_ROWS + 1 }, (_, i) => ({ id: String(i), name: "A" }))).errors.length).toBeGreaterThan(0);
  });
  it("ignores unknown fields instead of storing them", () => {
    const r = validateRows([{ ...ok, evil: "<script>", __proto__: { polluted: true } }]);
    expect(r.rows[0]).not.toHaveProperty("evil");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it("empty register is valid", () => expect(validateRows([])).toEqual({ rows: [], errors: [] }));
});
