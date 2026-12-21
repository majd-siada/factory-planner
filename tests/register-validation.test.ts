import { describe, expect, it } from "vitest";
import { validateCell, validateRows } from "@/lib/register-validation";

const bad = (code: string) => ({ ok: false, code });

describe("validateCell", () => {
  it("name: text, no digits, required", () => {
    expect(validateCell("name", " Hummus Original ")).toEqual({ ok: true, value: "Hummus Original" });
    expect(validateCell("name", "Hummus 275g")).toEqual(bad("name_digits"));
    expect(validateCell("name", "")).toEqual(bad("required"));
    expect(validateCell("name", "   ")).toEqual(bad("required"));
    expect(validateCell("name", undefined)).toEqual(bad("required"));
    expect(validateCell("name", 12)).toEqual(bad("name_digits"));
  });
  it("id: digits only, required", () => {
    expect(validateCell("id", "194101")).toEqual({ ok: true, value: "194101" });
    expect(validateCell("id", 194101)).toEqual({ ok: true, value: "194101" });
    expect(validateCell("id", "19a101")).toEqual(bad("id_not_digits"));
    expect(validateCell("id", "19 101")).toEqual(bad("id_not_digits"));
    expect(validateCell("id", "-5")).toEqual(bad("id_not_digits"));
    expect(validateCell("id", "")).toEqual(bad("required"));
    expect(validateCell("id", null)).toEqual(bad("required"));
  });
  it("cartonCount: non-negative whole number, empty = cleared", () => {
    expect(validateCell("cartonCount", "144")).toEqual({ ok: true, value: 144 });
    expect(validateCell("cartonCount", 0)).toEqual({ ok: true, value: 0 });
    expect(validateCell("cartonCount", "1 200")).toEqual({ ok: true, value: 1200 });
    expect(validateCell("cartonCount", "")).toEqual({ ok: true, value: undefined });
    expect(validateCell("cartonCount", null)).toEqual({ ok: true, value: undefined });
    expect(validateCell("cartonCount", "2.5")).toEqual(bad("not_whole"));
    expect(validateCell("cartonCount", "abc")).toEqual(bad("not_whole"));
    expect(validateCell("cartonCount", -3)).toEqual(bad("negative"));
    expect(validateCell("cartonCount", "-3")).toEqual(bad("negative"));
    expect(validateCell("cartonCount", Number.NaN)).toEqual(bad("not_whole"));
  });
  it("reserve: non-negative number", () => {
    expect(validateCell("reserve", "2,5")).toEqual({ ok: true, value: 2.5 });
    expect(validateCell("reserve", 0)).toEqual({ ok: true, value: 0 });
    expect(validateCell("reserve", "")).toEqual({ ok: true, value: undefined });
    expect(validateCell("reserve", "x")).toEqual(bad("not_number"));
    expect(validateCell("reserve", -1)).toEqual(bad("negative"));
    expect(validateCell("reserve", Infinity)).toEqual(bad("not_number"));
  });
  it("allergen and other text cells: trimmed text, empty = cleared, too long = invalid", () => {
    expect(validateCell("allergen", " Sesam ")).toEqual({ ok: true, value: "Sesam" });
    expect(validateCell("allergen", "")).toEqual({ ok: true, value: undefined });
    expect(validateCell("allergen", "x".repeat(61))).toEqual(bad("invalid"));
    expect(validateCell("group", "Medium/Large")).toEqual({ ok: true, value: "Medium/Large" });
    expect(validateCell("brand", 5)).toEqual(bad("invalid"));
  });
  it("line, unit, flexible, kgPerCarton", () => {
    expect(validateCell("line", "2")).toEqual({ ok: true, value: 2 });
    expect(validateCell("line", "")).toEqual({ ok: true, value: undefined });
    expect(validateCell("line", 5)).toEqual(bad("invalid"));
    expect(validateCell("unit", "kg")).toEqual({ ok: true, value: "kg" });
    expect(validateCell("unit", "pallet")).toEqual(bad("invalid"));
    expect(validateCell("flexible", true)).toEqual({ ok: true, value: true });
    expect(validateCell("flexible", "false")).toEqual({ ok: true, value: false });
    expect(validateCell("flexible", "maybe")).toEqual(bad("invalid"));
    expect(validateCell("kgPerCarton", "1,65")).toEqual({ ok: true, value: 1.65 });
    expect(validateCell("kgPerCarton", "0")).toEqual(bad("negative")); // must be above 0
    expect(validateCell("kgPerCarton", -2)).toEqual(bad("negative"));
    expect(validateCell("kgPerCarton", "x")).toEqual(bad("not_number"));
  });
});

describe("validateRows (a whole register)", () => {
  it("returns every error with the row id and field, and flags duplicate ids", () => {
    const { errors } = validateRows([
      { id: "194101", name: "Hummus Original", cartonCount: 144 },
      { id: "19x", name: "Falafel 2kg" },
      { id: "194101", name: "Dupe" },
      { id: "194102", name: "Ok", reserve: -1 },
    ]);
    expect(errors).toEqual([
      { id: "19x", field: "id", code: "id_not_digits" },
      { id: "19x", field: "name", code: "name_digits" },
      { id: "194101", field: "id", code: "invalid" },
      { id: "194102", field: "reserve", code: "negative" },
    ]);
  });
  it("returns the cleaned rows when valid", () => {
    const r = validateRows([{ id: 194101 as never, name: " Hummus ", allergen: " ", group: "Small", flexible: "true" as never }]);
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([{ id: "194101", name: "Hummus", group: "Small", flexible: true }]);
  });
  it("rejects a non-array, too many rows and non-object rows", () => {
    expect(validateRows("x").errors).toEqual([{ id: "", field: "id", code: "invalid" }]);
    expect(validateRows([null]).errors).toEqual([{ id: "", field: "id", code: "invalid" }]);
    expect(validateRows(Array.from({ length: 2001 }, (_, i) => ({ id: String(i), name: "A" }))).errors[0]).toEqual({ id: "", field: "id", code: "invalid" });
  });
});

describe("validateRows with existing rows: only changed cells are validated", () => {
  const existing = [{ id: "194101", name: "Hummus 2 i 1", sheetName: "Hummus 2 i 1", cartonCount: 144 }];
  it("a seeded name with digits does not fail the register when it is not edited", () => {
    const r = validateRows([{ id: "194101", name: "Hummus 2 i 1", cartonCount: 144, group: "Small" }], existing);
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([{ id: "194101", name: "Hummus 2 i 1", sheetName: "Hummus 2 i 1", cartonCount: 144, group: "Small" }]);
  });
  it("a hand-typed name with digits is rejected, an edited number is validated", () => {
    const r = validateRows([{ id: "194101", name: "Hummus 3", cartonCount: -1 }], existing);
    expect(r.errors).toEqual([{ id: "194101", field: "name", code: "name_digits" }, { id: "194101", field: "cartonCount", code: "negative" }]);
  });
  it("a row that is not stored yet is fully validated", () => {
    expect(validateRows([{ id: "5", name: "A1" }], existing).errors).toEqual([{ id: "5", field: "name", code: "name_digits" }]);
  });
  it("clearing an optional cell removes it", () => {
    expect(validateRows([{ id: "194101", name: "Hummus 2 i 1", cartonCount: "" }], existing).rows[0]).not.toHaveProperty("cartonCount");
  });
});

describe("QA findings: objects and -0", () => {
  it("name and id reject objects and arrays", () => {
    expect(validateCell("name", { a: 1 })).toEqual({ ok: false, code: "invalid" });
    expect(validateCell("name", ["x"])).toEqual({ ok: false, code: "invalid" });
    expect(validateCell("id", ["1"])).toEqual({ ok: false, code: "id_not_digits" });
    expect(validateCell("id", { toString: () => "1" })).toEqual({ ok: false, code: "id_not_digits" });
  });
  it("negative zero becomes 0", () => {
    expect(Object.is((validateCell("cartonCount", "-0") as { value: number }).value, 0)).toBe(true);
    expect(Object.is((validateCell("cartonCount", -0) as { value: number }).value, 0)).toBe(true);
    expect(Object.is((validateCell("reserve", "-0") as { value: number }).value, 0)).toBe(true);
  });
});
