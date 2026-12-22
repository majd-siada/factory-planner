// The plan view (planForDate / run-plan / trial) and the inventory view must give the same numbers.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { cartonCountsOf, computeInventory } from "@/lib/inventory-model";
import { parseWorkbook } from "@/lib/order-source";
import { planForDate, type Cell } from "@/lib/planning";
import { EMPTY_PARAMS } from "@/lib/inventory";
import { planFromUpload } from "@/lib/trial";

const dir = mkdtempSync(path.join(tmpdir(), "plan-consistency-"));
process.env.DB_FILE = path.join(dir, "t.db");
process.env.ORDERS_FILE = path.join(process.cwd(), "data", "sample-orders.xlsx");
process.env.DISABLE_SCHEDULER = "1";
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const HEADER = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan TIS", "K1"];
const sheet = (rows: Cell[][]) => [{ name: "652", rows: [HEADER, ...rows] }];
const P = (o: object) => ({ ...EMPTY_PARAMS, ...o });
const DAY = "2026-12-22"; // Tuesday, sheet 652

describe("worked example: reserve 1000, on hand 700, orders 4000", () => {
  const sheets = sheet([[1, "Hummus A", 700, 0, 0, 4000]]);
  const params = { "1": P({ reserve: 1000, safety: 0, coverageDays: 1 }) };
  const cartonCounts = { "1": 144 };

  it("both views: available -300, net 4300 -> 4320 = 30 pallets x 144", () => {
    // inventory view (the sheet's only day block is Tuesday, with the 4000 orders)
    const inv = computeInventory({ sheets, date: DAY, movements: [], params, defaultCoverageDays: 1, horizonDays: 7, cartonCounts }).items[0];
    expect(inv).toMatchObject({ available: -300, netRequirement: 4300, recommended: 4320, batches: 30 });
    // plan view
    const plan = planForDate(sheets, DAY, () => ({ line: 1 }), 0, "suggestion", { params, cartonCounts });
    const item = plan.lines[0].items[0];
    expect(item).toMatchObject({ available: -300, netRequirement: inv.netRequirement, rounded: inv.recommended, pallets: inv.batches, palletSize: 144, batchSource: "register", assumed: false });
    expect(item.quantity).toBe(item.rounded);
    expect(plan.totalCartons).toBe(item.rounded);
  });

  it("the plan row shows the reserve and the pallet rounding", () => {
    const sheetsMon = [{ name: "652", rows: [["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1"], [1, "Hummus A", 700, 0, 0, 4000]] as Cell[][] }];
    const plan = planForDate(sheetsMon, "2026-12-21", () => ({ line: 1 }), 0, "suggestion", { params, cartonCounts });
    const item = plan.lines[0].items[0];
    expect(item).toMatchObject({ reserve: 1000, available: -300, position: -300, netRequirement: 4300, rounded: 4320, pallets: 30, palletSize: 144, quantity: 4320 });
    expect(item.explanation).toBe("Stock -300 (on hand 700, reserve 1000, reserved 0, incoming 0); orders next 1 day 4000; safety 0; target 4000; required 4300 -> rounded to 4320 = 30 pallets x 144.");
  });

  it("an explicit batchSize wins; no cartonCount falls back to an assumed default; quantityBasis 'orders' still means the day's orders", () => {
    const sheetsMon = [{ name: "652", rows: [["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1"], [1, "Hummus A", 700, 0, 0, 4000]] as Cell[][] }];
    const run = (p: object, cc: Record<string, number>, basis: "suggestion" | "orders" = "suggestion") =>
      planForDate(sheetsMon, "2026-12-21", () => ({ line: 1 }), 0, basis, { params: { "1": P({ reserve: 1000, safety: 0, coverageDays: 1, ...p }) }, cartonCounts: cc }).lines[0].items[0];
    expect(run({ batchSize: 100 }, cartonCounts)).toMatchObject({ rounded: 4300, palletSize: 100, batchSource: "setting", assumed: false });
    expect(run({}, {})).toMatchObject({ rounded: 4300, palletSize: 1, batchSource: "default", assumed: true });
    expect(run({}, cartonCounts, "orders")).toMatchObject({ quantity: 4000, rounded: 4320 });
    expect(run({ capacity: 1000 }, cartonCounts)).toMatchObject({ rounded: 864, pallets: 6, capped: true }); // capacity caps in whole pallets
  });
});

describe("sample workbook: every plan item equals the inventory item for the same product and date", () => {
  it("net requirement, rounded production, pallets and pallet size agree for all products", async () => {
    const sheets = await parseWorkbook(readFileSync("data/sample-orders.xlsx"));
    const params = { "100101": P({ reserve: 300, safety: 20 }), "100102": P({ reserve: 40 }) };
    const cartonCounts = { "100101": 144, "100202": 24 };
    for (const lookahead of [0, 1, 2]) {
      const plan = planForDate(sheets, DAY, () => ({ line: 1 }), lookahead, "suggestion", { params, cartonCounts });
      const inv = computeInventory({ sheets, date: DAY, movements: [], params, defaultCoverageDays: lookahead + 1, horizonDays: 14, cartonCounts });
      const byId = new Map(inv.items.map((i) => [i.id, i]));
      const items = plan.lines.flatMap((l) => l.items);
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) {
        const i = byId.get(item.id)!;
        expect([item.netRequirement, item.rounded, item.pallets, item.palletSize, item.available, item.position]).toEqual([i.netRequirement, i.recommended, i.batches, i.params.batchSize.value, i.available, i.position]);
        expect(item.quantity).toBe(i.recommended);
      }
      // nothing the inventory wants to make is missing from the plan
      const planned = new Set(items.map((i) => i.id));
      for (const i of inv.items) if (i.recommended > 0) expect(planned.has(i.id)).toBe(true);
    }
  });
});

describe("run-plan (database path) and trial give the same numbers as the inventory view", () => {
  it("runPlan uses reserve, cartonCount and recorded movements from the database", async () => {
    const db = await import("@/lib/db");
    const { runPlan } = await import("@/lib/run-plan");
    const svc = await import("@/lib/inventory-service");
    db.saveRegister({ "100101": { name: "Hummus Original", line: 1, cartonCount: 144, allergen: "Sesam", group: "Medium/Large" } });
    db.saveParams("100101", { reserve: 500 });
    const NOW = new Date("2026-12-21T09:00:00Z"); // plan date 2026-12-22
    await runPlan("manual", NOW);
    const run = db.latestPlanRun()!;
    expect(run.planDate).toBe(DAY);
    const item = run.result!.lines.flatMap((l) => l.items).find((i) => i.id === "100101");
    const inv = ((await svc.inventoryResponse(DAY)).body as { items: { id: string; netRequirement: number; recommended: number; reserve: number; params: { batchSize: { value: number } } }[] }).items.find((i) => i.id === "100101")!;
    expect(inv.reserve).toBe(500);
    expect(inv.params.batchSize.value).toBe(144);
    if (inv.recommended > 0) {
      expect(item).toMatchObject({ reserve: 500, palletSize: 144, netRequirement: inv.netRequirement, rounded: inv.recommended });
      expect(item!.quantity % 144).toBe(0);
    } else {
      expect(item).toBeUndefined();
    }
  });

  it("the trial register (reserve, cartonCount) drives the plan; plan items carry the explanation in the UI language", async () => {
    const file = new File([new Uint8Array(readFileSync("data/sample-orders.xlsx"))], "orders.xlsx");
    const register = JSON.stringify({ "100101": { line: 1, cartonCount: 144, reserve: 5000, allergen: "x", group: "Medium/Large" } });
    const run = await planFromUpload(file, DAY, "1", new Date("2026-12-21T09:00:00Z"), register);
    const item = run.result!.lines.flatMap((l) => l.items).find((i) => i.id === "100101")!;
    expect(item).toMatchObject({ reserve: 5000, palletSize: 144, batchSource: "register", assumed: false });
    expect(item.rounded! % 144).toBe(0);
    expect(item.rounded).toBe(Math.ceil(item.netRequirement! / 144) * 144);
    expect(item.explanation).toContain("reserve 5000");
    expect(cartonCountsOf({ "100101": { cartonCount: 144 }, "2": {} })).toEqual({ "100101": 144 });
  });
});

describe("duplicate article number on one sheet", () => {
  it("is planned once and reported as a problem", () => {
    const sheets = [{ name: "652", rows: [["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1"], [1, "Hummus A", 0, 0, 0, 100], [1, "Hummus A", 0, 0, 0, 100]] as Cell[][] }];
    const plan = planForDate(sheets, "2026-12-21", () => ({ line: 1 }), 0, "suggestion", {});
    expect(plan.lines[0].items).toHaveLength(1);
    expect(plan.totalCartons).toBe(plan.lines[0].items[0].quantity);
    expect(plan.problems).toEqual([{ kind: "duplicate_product", sheet: "652", product: "Hummus A (1)" }]);
  });
});
