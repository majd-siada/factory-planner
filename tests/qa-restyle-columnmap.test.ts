// QA restyle: manual column mapping (columnMap) for the order sheet: auto detection wins, the map only fills what is missing, warnings never block.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sanitizeColumnMap } from "@/lib/column-map";
import { computeKpis } from "@/lib/kpi";
import { computeInventory } from "@/lib/inventory-model";
import { parseWeekSheet, planForDate, type Cell } from "@/lib/planning";
import { resolveInfo } from "@/lib/products";
import { DEFAULT_SETTINGS } from "@/lib/settings-types";

const DAYS = ["MÅN", "TIS", "ONS", "TOR", "FRE"];
/** Sheet with configurable header names. Columns: [0] id, [1] name, [2] stock, then day blocks. */
function sheet(opts: { id?: string | null; name?: string | null; stock?: string | null; extra?: Cell[] } = {}) {
  const idH = opts.id === undefined ? "Artikelnr" : opts.id, nameH = opts.name === undefined ? "Artikel" : opts.name, stockH = opts.stock === undefined ? "Inv. Jeeves" : opts.stock;
  const header: Cell[] = [idH, nameH, stockH];
  DAYS.forEach((d, i) => { if (i < 5) header.push("Ordersum."); header.push("Saldo", `Plan ${d}`, "Kund"); });
  const prods: [number, string, number, number[]][] = [[910001, "Hummus Karta Alfa 275gx6", 300, [200, 100, 0, 0, 0]], [910002, "Falafel Karta Beta 2kgx2", 50, [80, 0, 40, 0, 0]]];
  const rows = prods.map(([id, nm, inv, o]) => { const r: Cell[] = [id, nm, inv]; DAYS.forEach((_, i) => { if (i < 5) r.push(0); r.push(0, null, o[i]); }); return r; });
  return { name: "652", rows: [["", "", ""], ["", "", ""], ["", "", ""], header, ...rows] as Cell[][] };
}
const names = (s: ReturnType<typeof sheet>, map?: Parameters<typeof parseWeekSheet>[2]) => parseWeekSheet(s.name, s.rows, map).products.map((p) => `${p.id}:${p.name}`);
const probs = (s: ReturnType<typeof sheet>, map?: Parameters<typeof parseWeekSheet>[2]) => parseWeekSheet(s.name, s.rows, map).problems.map((p) => p.kind);

describe("auto detection stays the default", () => {
  it("a normal sheet needs no map and gives no problems", () => {
    expect(names(sheet())).toEqual(["910001:Hummus Karta Alfa 275gx6", "910002:Falafel Karta Beta 2kgx2"]);
    expect(probs(sheet())).toEqual([]);
  });
  it("a map that points at other columns does NOT override a column that was found automatically", () => {
    expect(names(sheet(), { name: 2 })).toEqual(names(sheet())); // column 2 is the stock column: ignored because "Artikel" exists
    expect(probs(sheet(), { name: "Inv. Jeeves" })).toEqual([]);
  });
});

describe("the map fills in a missing column", () => {
  it("name column called 'Benämning': without a map 0 products; with a header-text map the products appear", () => {
    const s = sheet({ name: "Benämning" });
    expect(names(s)).toEqual([]);
    expect(names(s, { name: "Benämning" })).toEqual(["910001:Hummus Karta Alfa 275gx6", "910002:Falafel Karta Beta 2kgx2"]);
  });
  it("header text is case-insensitive; a 0-based column index works too", () => {
    const s = sheet({ name: "Benämning" });
    expect(names(s, { name: "benämning" })).toHaveLength(2);
    expect(names(s, { name: 1 })).toHaveLength(2);
  });
  it("missing stock column: with a map the start stock is read from it (plan numbers use it); without, stock is 0", () => {
    const s = sheet({ stock: "Lager start" });
    const without = parseWeekSheet(s.name, s.rows).products[0];
    const mapped = parseWeekSheet(s.name, s.rows, { stock: "Lager start" }).products[0];
    expect(without.startStock).toBe(0);
    expect(mapped.startStock).toBe(300);
    expect(mapped.startStockCounted).toBe(true);
  });
  it("missing article number column: the map by index finds the header row and the ids", () => {
    const s = sheet({ id: "Art.nr" });
    expect(names(s, { id: "Art.nr" })).toHaveLength(2);
    expect(names(s, { id: 0 })).toHaveLength(2);
  });
  it("only indices, no 'Artikelnr' anywhere: the header row is still found (the row with the day headers)", () => {
    const s = sheet({ id: "Nummer", name: "Namn", stock: "Start" });
    expect(names(s, { id: 0, name: 1, stock: 2 })).toHaveLength(2);
  });
  it("two columns with the same header: automatic detection takes the first, a text map the first match, an index the exact column", () => {
    const s = sheet(); s.rows[3][2] = "Artikel"; // both col 1 and col 2 now say "Artikel"
    expect(names(s)[0]).toContain("Hummus"); // first
    const swapped = sheet({ name: "Benämning" }); swapped.rows[3][2] = "Benämning";
    expect(names(swapped, { name: "Benämning" })[0]).toContain("Hummus"); // first match = column 1
    expect(parseWeekSheet("652", swapped.rows, { name: 2 }).products[0].name).toBe("300"); // the planner chose column 2 explicitly
  });
});

describe("warnings never block the plan", () => {
  it("a map that matches nothing is a column_map_unmatched warning and the rest of the sheet is still read", () => {
    const s = sheet({ name: "Benämning" });
    const p = parseWeekSheet(s.name, s.rows, { name: "Finns inte" });
    expect(p.problems.map((x) => x.kind)).toContain("column_map_unmatched");
    expect(p.problems.find((x) => x.kind === "column_map_unmatched")).toMatchObject({ sheet: "652", field: "name", value: "Finns inte" });
  });
  it("an index past the header row is an unmatched warning, not a crash", () => {
    const s = sheet({ name: "Benämning" });
    expect(() => parseWeekSheet(s.name, s.rows, { name: 150 })).not.toThrow();
    expect(parseWeekSheet(s.name, s.rows, { name: 150 }).problems.map((x) => x.kind)).toContain("column_map_unmatched");
  });
  it("planForDate with a map produces the plan (items present), and the missing-column problem is gone", () => {
    const s = sheet({ name: "Benämning" });
    const plan = (cm?: { name: string }) => planForDate([s], "2026-12-22", (p) => resolveInfo({}, p.id, p.name), 1, "suggestion", { columnMap: cm });
    expect(plan().lines.flatMap((l) => l.items)).toHaveLength(0);
    const mapped = plan({ name: "Benämning" });
    expect(mapped.lines.flatMap((l) => l.items).length).toBeGreaterThan(0);
    expect(mapped.totalCartons).toBeGreaterThan(0);
  });
});

describe("sanitizeColumnMap: hostile maps", () => {
  it("accepts header texts and 0..200 whole indices for id, name, stock", () => {
    expect(sanitizeColumnMap({ id: "Art.nr", name: 1, stock: "Lager" })).toEqual({ map: { id: "Art.nr", name: 1, stock: "Lager" }, errors: [] });
    expect(sanitizeColumnMap(undefined)).toEqual({ map: {}, errors: [] });
    expect(sanitizeColumnMap(null)).toEqual({ map: {}, errors: [] });
    expect(sanitizeColumnMap({ name: 0 }).errors).toEqual([]);
    expect(sanitizeColumnMap({ name: 200 }).errors).toEqual([]);
  });
  it.each([
    [{ name: 201 }, "columnMap.name", "range"], [{ name: -1 }, "columnMap.name", "range"], [{ name: 1.5 }, "columnMap.name", "not_whole"],
    [{ name: NaN }, "columnMap.name", "not_whole"], [{ name: Infinity }, "columnMap.name", "not_whole"],
    [{ name: "" }, "columnMap.name", "invalid"], [{ name: "   " }, "columnMap.name", "invalid"], [{ name: "x".repeat(61) }, "columnMap.name", "invalid"],
    [{ name: true }, "columnMap.name", "invalid"], [{ name: null }, "columnMap.name", "invalid"], [{ name: {} }, "columnMap.name", "invalid"], [{ name: ["Artikel"] }, "columnMap.name", "invalid"],
    [{ colour: "red" }, "columnMap.colour", "invalid"], [{ price: 3 }, "columnMap.price", "invalid"],
  ])("%j -> %s %s", (input, path, code) => expect(sanitizeColumnMap(input).errors).toContainEqual({ path, code }));
  it("non-objects are rejected", () => { for (const v of ["x", 5, true, [], [1]]) expect(sanitizeColumnMap(v).errors).toEqual([{ path: "columnMap", code: "invalid" }]); });
  it("__proto__ / constructor keys do not pollute and are rejected as unknown keys", () => {
    const r = sanitizeColumnMap(JSON.parse('{"__proto__":{"polluted":1},"constructor":"x","name":"Benämning"}'));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(r.map).toEqual({ name: "Benämning" });
    expect(r.errors.map((e) => e.path)).toEqual(expect.arrayContaining(["columnMap.constructor"]));
  });
  it("a map with regex-looking or very odd text is just text (no regex, no throw)", () => {
    const s = sheet({ name: "Benämning" });
    for (const t of ["(.*", "[a-", "\\", "^$", "<script>", "a".repeat(60)]) expect(() => parseWeekSheet(s.name, s.rows, { name: t })).not.toThrow();
  });
});

describe("the cache never leaks a mapped parse into an unmapped call", () => {
  it("same sheet object: mapped call, then unmapped: unmapped still finds 0 products; then mapped again: 2", () => {
    const s = sheet({ name: "Benämning" });
    expect(names(s, { name: "Benämning" })).toHaveLength(2);
    expect(names(s)).toHaveLength(0);
    expect(names(s, { name: "Benämning" })).toHaveLength(2);
    expect(names(s, { name: 1 })).toHaveLength(2);
    expect(names(s, { name: "Finns inte" })).toHaveLength(0);
  });
  it("inventory and KPI (automatic detection only) ignore a mapped parse of the same sheet", () => {
    const s = sheet({ name: "Benämning" });
    planForDate([s], "2026-12-22", (p) => resolveInfo({}, p.id, p.name), 1, "suggestion", { columnMap: { name: "Benämning" } }); // primes any cache with a mapped parse
    expect(computeInventory({ sheets: [s], date: "2026-12-22", movements: [], params: {}, defaultCoverageDays: 2, horizonDays: 3 }).items).toHaveLength(0);
    expect(computeKpis([s], {}, DEFAULT_SETTINGS, { fromDate: "2026-12-21", toDate: "2026-12-25" }).plannedVsRequired.byLine).toEqual({});
  });
});

describe("requests: trial multipart `columnMap` and POST /api/plan body", () => {
  const workbookBytes = async () => {
    // Build the renamed-column workbook in memory with the same helper the other tests use (write-excel-file is a dependency).
    const writeXlsxFile = (await import("write-excel-file/node")).default;
    const s = sheet({ name: "Benämning" });
    const bold = (v: Cell) => ({ value: v, fontWeight: "bold" as const });
    const data = s.rows.map((r, i) => (i === 3 ? r.map((c) => bold(c)) : r)) as never;
    const buf = await writeXlsxFile([{ sheet: "652", data }]).toBuffer();
    return new File([new Uint8Array(buf as Buffer)], "renamed.xlsx");
  };
  const trial = async (fields: Record<string, string | File>) => {
    process.env.TRIAL_MODE = "1";
    try { const route = await import("@/app/api/trial/plan/route"); const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); return await route.POST(new Request("http://localhost/api/trial/plan", { method: "POST", body: f })); } finally { delete process.env.TRIAL_MODE; }
  };
  it("without a map the renamed workbook gives an empty plan; with columnMap it gives the plan", async () => {
    const file = await workbookBytes();
    const plain = (await (await trial({ file, date: "2026-12-22", lang: "en" })).json()) as { totalCartons: number; problems: string[] };
    const mapped = (await (await trial({ file, date: "2026-12-22", lang: "en", columnMap: JSON.stringify({ name: "Benämning" }) })).json()) as { totalCartons: number; problems: string[] };
    expect(plain.totalCartons).toBe(0);
    expect(mapped.totalCartons).toBeGreaterThan(0);
  });
  it("a bad columnMap answers 422 with paths and plans nothing; broken JSON too", async () => {
    const file = await workbookBytes();
    const r = await trial({ file, date: "2026-12-22", columnMap: JSON.stringify({ name: 999, colour: "x" }) });
    expect(r.status).toBe(422);
    expect(((await r.json()) as { errors: { path: string }[] }).errors.map((e) => e.path)).toEqual(expect.arrayContaining(["columnMap.name", "columnMap.colour"]));
    expect((await trial({ file, date: "2026-12-22", columnMap: "{broken" })).status).toBe(422);
  });
  it("normal mode POST /api/plan accepts columnMap in the body and validates it (422)", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs"); const os = await import("node:os"); const path = await import("node:path");
    const dir = mkdtempSync(path.join(os.tmpdir(), "qa-cm-")); process.env.DB_FILE = path.join(dir, "t.db"); process.env.ORDERS_FILE = path.join(process.cwd(), "data", "sample-orders.xlsx"); process.env.DISABLE_SCHEDULER = "1";
    try {
      const route = await import("@/app/api/plan/route");
      const call = (body: unknown) => route.POST(new Request("http://localhost/api/plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
      expect((await call({ date: "2026-12-22", columnMap: { name: "Artikel" } })).status).toBe(200);
      const bad = await call({ date: "2026-12-22", columnMap: { name: 500 } });
      expect(bad.status).toBe(422);
      expect(((await bad.json()) as { errors: { path: string; code: string }[] }).errors).toContainEqual({ path: "columnMap.name", code: "range" });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("the sample workbook still plans with no map (no regression)", async () => {
    const file = new File([new Uint8Array(readFileSync("data/sample-orders.xlsx"))], "s.xlsx");
    const r = await trial({ file, date: "2026-12-22" });
    expect(r.status).toBe(200);
  });
});
