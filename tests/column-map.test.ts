import { describe, expect, it } from "vitest";
import { sanitizeColumnMap } from "@/lib/column-map";
import { computeInventory } from "@/lib/inventory-model";
import { parseWeekSheet, planForDate, type Cell } from "@/lib/planning";

// A made-up sheet whose headers are renamed: "Art.nr" instead of "Artikelnr", "Produkt" instead of "Artikel", "Lager" instead of "Inv. Jeeves".
const renamed: Cell[][] = [
  ["Art.nr", "Produkt", "Lager", "Ordersum.", "Plan TIS", "K1"],
  [1, "Hummus A", 100, 0, 0, 40],
];
const auto: Cell[][] = [["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan TIS", "K1"], [1, "Hummus A", 100, 0, 0, 40]];

describe("sanitizeColumnMap", () => {
  it("accepts header text or a 0-based column index for id, name and stock", () => {
    expect(sanitizeColumnMap({ id: "Art.nr", name: 1, stock: "Lager" })).toEqual({ map: { id: "Art.nr", name: 1, stock: "Lager" }, errors: [] });
    expect(sanitizeColumnMap(undefined)).toEqual({ map: {}, errors: [] });
    expect(sanitizeColumnMap(null)).toEqual({ map: {}, errors: [] });
    expect(sanitizeColumnMap({ id: "  Art.nr  " }).map).toEqual({ id: "Art.nr" });
  });
  it.each([
    ["nope", "columnMap", "invalid"],
    [[1], "columnMap", "invalid"],
    [{ colour: 3 }, "columnMap.colour", "invalid"],
    [{ id: "" }, "columnMap.id", "invalid"],
    [{ id: "x".repeat(61) }, "columnMap.id", "invalid"],
    [{ id: -1 }, "columnMap.id", "range"],
    [{ id: 201 }, "columnMap.id", "range"],
    [{ id: 1.5 }, "columnMap.id", "not_whole"],
    [{ id: true }, "columnMap.id", "invalid"],
    [{ id: {} }, "columnMap.id", "invalid"],
  ])("rejects %j", (input, path, code) => expect(sanitizeColumnMap(input).errors).toContainEqual({ path, code }));
  it("does not pollute and is bounded to three known fields", () => {
    const r = sanitizeColumnMap(JSON.parse('{"__proto__":{"x":1},"id":2}'));
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(r.map).toEqual({ id: 2 });
    expect(r.errors).toEqual([{ path: "columnMap.__proto__", code: "invalid" }]);
  });
});

describe("parseWeekSheet with a column map", () => {
  it("without a map a renamed sheet cannot be read (as today)", () => {
    const r = parseWeekSheet("652", renamed);
    expect(r.products).toEqual([]);
    expect(r.problems).toEqual([{ kind: "header_missing", sheet: "652", column: "Artikelnr" }]);
  });
  it("by header text: the renamed sheet reads like the automatic one", () => {
    const mapped = parseWeekSheet("652", renamed, { id: "Art.nr", name: "Produkt", stock: "Lager" });
    expect(mapped.problems).toEqual([]);
    expect(mapped.products).toEqual(parseWeekSheet("652", auto).products);
  });
  it("by 0-based column index", () => {
    const mapped = parseWeekSheet("652", renamed, { id: 0, name: 1, stock: 2 });
    expect(mapped.problems).toEqual([]);
    expect(mapped.products[0]).toMatchObject({ id: "1", name: "Hummus A", startStock: 100, startStockCounted: true });
  });
  it("automatic detection stays the default and WINS where it finds the column", () => {
    // wrong map on a sheet that has the headers: ignored
    const r = parseWeekSheet("652", auto, { id: 5, name: 4, stock: "K1" });
    expect(r.problems).toEqual([]);
    expect(r.products[0]).toMatchObject({ id: "1", name: "Hummus A", startStock: 100 });
    // per column: only the missing one is mapped
    const half: Cell[][] = [["Artikelnr", "Artikel", "Lager", "Ordersum.", "Plan TIS", "K1"], [1, "Hummus A", 77, 0, 0, 40]];
    expect(parseWeekSheet("652", half, { stock: "Lager" }).products[0].startStock).toBe(77);
    expect(parseWeekSheet("652", half).problems).toEqual([{ kind: "header_missing", sheet: "652", column: "Inv. Jeeves" }]);
  });
  it("a mapping that matches nothing is a warning, never a failure", () => {
    const r = parseWeekSheet("652", renamed, { id: "Finns inte", name: "Produkt", stock: "Lager" });
    expect(r.products).toEqual([]);
    expect(r.problems).toEqual([{ kind: "column_map_unmatched", sheet: "652", field: "id", value: "Finns inte" }]);
    const outOfRange = parseWeekSheet("652", renamed, { id: 0, name: 1, stock: 99 });
    expect(outOfRange.problems).toEqual([{ kind: "column_map_unmatched", sheet: "652", field: "stock", value: "99" }]);
    expect(outOfRange.products[0]).toMatchObject({ id: "1", startStock: 0, startStockCounted: false }); // plans with no stock count
  });
});

describe("the map reaches the plan and the inventory view, and is part of the cache key", () => {
  const sheets = [{ name: "652", rows: renamed }];
  const map = { id: "Art.nr", name: "Produkt", stock: "Lager" } as const;
  it("planForDate with the map plans the renamed sheet; without it, it reports the missing sheet columns", () => {
    const withMap = planForDate(sheets, "2026-12-22", () => ({ line: 1 }), 0, "suggestion", { columnMap: map });
    expect(withMap.problems).toEqual([]);
    expect(withMap.products).toEqual([{ id: "1", name: "Hummus A" }]); // read (stock 100 covers the 40 orders, so nothing to produce)
    const without = planForDate(sheets, "2026-12-22", () => ({ line: 1 }), 0, "suggestion", {});
    expect(without.problems).toContainEqual({ kind: "header_missing", sheet: "652", column: "Artikelnr" });
    expect(without.products).toEqual([]);
  });
  it("computeInventory: the same rows parse differently with and without the map (cache key)", () => {
    const run = (columnMap?: typeof map) => computeInventory({ sheets, date: "2026-12-22", movements: [], params: {}, defaultCoverageDays: 1, horizonDays: 3, columnMap }).items;
    expect(run(map)).toHaveLength(1);
    expect(run()).toHaveLength(0);
    expect(run(map)).toHaveLength(1); // and back: the cache did not keep the unmapped result
  });
});
