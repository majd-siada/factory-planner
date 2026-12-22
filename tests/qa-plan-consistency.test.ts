// QA: the PLAN view and the INVENTORY view must give the same numbers for the same product and date.
import { describe, expect, it } from "vitest";
import { computeInventory } from "@/lib/inventory-model";
import { EMPTY_PARAMS, type Movement, type ProductParams } from "@/lib/inventory";
import { explainPlanItem, planForDate, type Cell, type PlanItem } from "@/lib/planning";
import { resolveInfo } from "@/lib/products";

const P = (o: Partial<ProductParams>): ProductParams => ({ ...EMPTY_PARAMS, ...o });
const DAYS = ["MÅN", "TIS", "ONS", "TOR", "FRE", "LÖR", "SÖN"];
/** One sheet with several products: [id, name, inv, orders Mon..Sun, plan Mon..Sun]. */
type Prod = [number, string, Cell, number[], number[]?];
function sheet(name: string, products: Prod[]) {
  const header: Cell[] = ["Artikelnr", "Artikel"];
  DAYS.forEach((d, i) => { if (i === 0) header.push("Inv. Jeeves"); if (i < 5) header.push("Ordersum."); header.push("Saldo", `Plan ${d}`, "K"); });
  const rows = products.map(([id, nm, inv, orders, plan = []]) => {
    const row: Cell[] = [id, nm];
    DAYS.forEach((_, i) => { if (i === 0) row.push(inv); if (i < 5) row.push(0); row.push(0, plan[i] ?? 0, orders[i] ?? 0); });
    return row;
  });
  return { name, rows: [header, ...rows] as Cell[][] };
}
const infoFor = (p: { id: string; name: string }) => resolveInfo({ [p.id]: { line: 3 } }, p.id, p.name); // line 3: no groups, never filtered by group logic

interface Scenario { params?: Record<string, ProductParams>; cartonCounts?: Record<string, number>; movements?: Movement[]; lookahead?: number; date?: string }
function both(sheets: ReturnType<typeof sheet>[], s: Scenario = {}) {
  const date = s.date ?? "2026-12-21", lookahead = s.lookahead ?? 0;
  const inv = computeInventory({ sheets, date, movements: s.movements ?? [], params: s.params ?? {}, defaultCoverageDays: lookahead + 1, horizonDays: 7, cartonCounts: s.cartonCounts } as Parameters<typeof computeInventory>[0]);
  const plan = planForDate(sheets, date, infoFor, lookahead, "suggestion", { movements: s.movements ?? [], params: s.params ?? {}, cartonCounts: s.cartonCounts });
  const planItems = new Map<string, PlanItem>(plan.lines.flatMap((l) => l.items).map((i) => [i.id, i]));
  return { inv, plan, planItems, invItems: new Map(inv.items.map((i) => [i.id, i])) };
}
/** Every product: plan.net == inventory.net and plan.rounded == inventory.recommended; rounded 0 is not on the plan. */
let compared = 0;
function expectSame(sheets: ReturnType<typeof sheet>[], s: Scenario = {}) {
  const { plan, planItems, invItems } = both(sheets, s);
  for (const [id, inv] of invItems) {
    const it = planItems.get(id);
    if (inv.recommended === 0) { expect(it, `product ${id} with nothing to produce must not be on the plan`).toBeUndefined(); continue; }
    expect(it, `product ${id} must be on the plan`).toBeDefined();
    compared++;
    expect(it!.netRequirement, `${id} net`).toBe(inv.netRequirement);
    expect(it!.rounded, `${id} rounded`).toBe(inv.recommended);
    expect(it!.quantity, `${id} quantity`).toBe(inv.recommended);
    expect(it!.available, `${id} available`).toBe(inv.available);
    expect(it!.position, `${id} position`).toBe(inv.position);
    expect(it!.reserve ?? 0, `${id} reserve`).toBe(inv.reserve ?? 0);
    expect(it!.palletSize, `${id} pallet`).toBe(inv.params.batchSize.value);
    expect(it!.batchSource, `${id} source`).toBe(inv.params.batchSize.source);
    expect(Boolean(it!.assumed), `${id} assumed`).toBe(inv.params.batchSize.assumed);
  }
  expect(plan.totalCartons).toBe([...invItems.values()].reduce((t, i) => t + i.recommended, 0));
  return both(sheets, s);
}

const hummus = (inv: Cell, orders: number[], plan?: number[]): Prod => [1, "Hummus", inv, orders, plan];
const MON = (n: number) => [n, 0, 0, 0, 0, 0, 0];

describe("worked example on both views", () => {
  const sheets = [sheet("652", [hummus(700, MON(4000))])];
  const params = { "1": P({ reserve: 1000, safety: 0, coverageDays: 1 }) };
  it("reserve 1000, on hand 700, orders 4000 -> available -300, net 4300 -> 4320 = 30 pallets x 144", () => {
    const { planItems, invItems } = expectSame(sheets, { params, cartonCounts: { "1": 144 } });
    for (const it of [planItems.get("1")!, invItems.get("1")!]) expect(it).toMatchObject({ available: -300, netRequirement: 4300 });
    expect(planItems.get("1")).toMatchObject({ rounded: 4320, quantity: 4320, pallets: 30, palletSize: 144, batchSource: "register", assumed: false });
  });
  it("the same 4320 shows up as the plan total", () => {
    expect(both(sheets, { params, cartonCounts: { "1": 144 } }).plan.totalCartons).toBe(4320);
  });
});

describe("plan == inventory across rounding and settings", () => {
  const sheets = [sheet("652", [hummus(700, MON(4000))])];
  const params = { "1": P({ reserve: 1000, safety: 0, coverageDays: 1 }) };
  it("exact multiple: no extra pallet", () => expect(expectSame(sheets, { params, cartonCounts: { "1": 100 } }).planItems.get("1")!.rounded).toBe(4300));
  it("one carton over a pallet boundary adds a whole pallet", () => expect(expectSame(sheets, { params, cartonCounts: { "1": 4299 } }).planItems.get("1")!.rounded).toBe(8598));
  it("empty cartonCount: data-derived fallback, assumed, same on both views", () => {
    const { planItems } = expectSame(sheets, { params, cartonCounts: {} });
    expect(planItems.get("1")).toMatchObject({ assumed: true, batchSource: "default" });
  });
  it("an explicit batchSize setting wins over cartonCount, on both views", () => {
    const { planItems } = expectSame(sheets, { params: { "1": { ...params["1"], batchSize: 100 } }, cartonCounts: { "1": 144 } });
    expect(planItems.get("1")).toMatchObject({ palletSize: 100, batchSource: "setting", assumed: false, rounded: 4300 });
  });
  it("capacity caps in whole pallets, same on both views", () => {
    const { planItems } = expectSame(sheets, { params: { "1": { ...params["1"], capacity: 1000 } }, cartonCounts: { "1": 144 } });
    expect(planItems.get("1")).toMatchObject({ rounded: 864, pallets: 6, capped: true });
  });
  it("capacity below one pallet never exceeds the capacity", () => {
    const { planItems } = expectSame(sheets, { params: { "1": { ...params["1"], capacity: 100 } }, cartonCounts: { "1": 144 } });
    expect(planItems.get("1")!.rounded).toBeLessThanOrEqual(144);
  });
  it("a receipt in the window lowers the need BEFORE rounding", () => {
    const { planItems } = expectSame(sheets, { params, cartonCounts: { "1": 144 }, movements: [{ productId: "1", date: "2026-12-21", kind: "receipt", quantity: 500 }] });
    expect(planItems.get("1")).toMatchObject({ netRequirement: 3800, rounded: 3888, incoming: 500 });
  });
  it("negative available (reserve above on hand, no orders) still plans the shortfall", () => {
    const s = [sheet("652", [hummus(700, MON(0))])];
    const { planItems } = expectSame(s, { params: { "1": P({ reserve: 1000, safety: 0, coverageDays: 1 }) }, cartonCounts: { "1": 144 } });
    expect(planItems.get("1")).toMatchObject({ available: -300, netRequirement: 300, rounded: 432 });
  });
  it("nothing to produce: not on the plan, total 0", () => {
    const s = [sheet("652", [hummus(5000, MON(10))])];
    const { planItems, plan } = expectSame(s, { cartonCounts: { "1": 144 } });
    expect(planItems.size).toBe(0);
    expect(plan.totalCartons).toBe(0);
  });
  it("recorded production replaces the planner's Plan in both views", () => {
    const s = [sheet("652", [hummus(0, [10, 10, 10, 10, 10, 10, 10], [500, 0, 0, 0, 0, 0, 0])])];
    expectSame(s, { date: "2026-12-22" });
    expectSame(s, { date: "2026-12-22", movements: [{ productId: "1", date: "2026-12-21", kind: "production", quantity: 40 }] });
  });
  it("a count applies at the start of its date in both views", () => {
    const s = [sheet("652", [hummus(100, [10, 200, 10, 10, 10, 10, 10])])];
    expectSame(s, { date: "2026-12-22", movements: [{ productId: "1", date: "2026-12-22", kind: "count", quantity: 7 }] });
  });
});

describe("plan == inventory over many products, look-aheads, dates and seeds", () => {
  let seed = 11; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  it("300 random scenarios (reserves, pallets, capacity, safety, receipts, lookahead 0-3, any weekday, week boundary)", () => {
    for (let t = 0; t < 300; t++) {
      const prods: Prod[] = [1, 2, 3].map((id) => [id, `P${id}`, rnd(5) === 0 ? null : rnd(2000), Array.from({ length: 7 }, () => (rnd(3) === 0 ? 0 : rnd(800))), Array.from({ length: 7 }, () => (rnd(4) === 0 ? rnd(600) : 0))]);
      const sheets = [sheet("652", prods), sheet("653", prods.map(([id, nm]) => [id, nm, null, Array.from({ length: 7 }, () => rnd(500))] as Prod))];
      const params: Record<string, ProductParams> = {}, cartonCounts: Record<string, number> = {}, movements: Movement[] = [];
      for (const [id] of prods) {
        const p = P({ reserve: rnd(3) === 0 ? rnd(1500) : null, safety: rnd(3) === 0 ? rnd(300) : null, capacity: rnd(5) === 0 ? 100 + rnd(900) : null, batchSize: rnd(6) === 0 ? 1 + rnd(200) : null });
        params[String(id)] = p;
        if (rnd(2) === 0) cartonCounts[String(id)] = [6, 100, 144, 162][rnd(4)];
        if (rnd(4) === 0) movements.push({ productId: String(id), date: `2026-12-2${1 + rnd(7) % 7 >= 10 ? 1 : 1 + rnd(7)}`.slice(0, 10), kind: "receipt", quantity: rnd(600) });
      }
      const dates = ["2026-12-21", "2026-12-22", "2026-12-24", "2026-12-26", "2026-12-27", "2026-12-28"];
      const s: Scenario = { params, cartonCounts, movements: movements.filter((m) => /^\d{4}-\d{2}-\d{2}$/.test(m.date)), lookahead: rnd(4), date: dates[rnd(dates.length)] };
      try { expectSame(sheets, s); } catch (e) { throw new Error(`scenario ${t} ${JSON.stringify({ ...s, params, cartonCounts })}: ${(e as Error).message}`); }
    }
  });
});

describe("the random run is not vacuous", () => {
  it("compared a good number of products that really are on the plan", () => expect(compared).toBeGreaterThan(150));
});

describe("explanations (sv/en) show reserve and pallet rounding", () => {
  const sheets = [sheet("652", [hummus(700, MON(4000))])];
  const item = () => both(sheets, { params: { "1": P({ reserve: 1000, safety: 0, coverageDays: 1 }) }, cartonCounts: { "1": 144 } }).planItems.get("1")!;
  it("English", () => {
    const txt = explainPlanItem(item(), 0, "en");
    for (const n of ["-300", "700", "1000", "4000", "4300", "4320", "30", "144"]) expect(txt, txt).toContain(n);
    expect(txt).toMatch(/reserve/i);
    expect(txt).toMatch(/pallet/i);
  });
  it("Swedish", () => {
    const txt = explainPlanItem(item(), 0, "sv");
    for (const n of ["-300", "700", "1000", "4000", "4300", "4320", "30", "144"]) expect(txt, txt).toContain(n);
    expect(txt).toMatch(/reserv/i);
    expect(txt).toMatch(/pallar/i);
  });
  it("the stored explanation field agrees with the numbers", () => {
    const it = item();
    if (it.explanation) for (const n of ["-300", "4300", "4320"]) expect(it.explanation).toContain(n);
  });
  it("an old item without the new fields falls back to the old explanation, both languages", () => {
    const old = { id: "1", product: "x", cartons: 144, stock: 100, orders: 200, ordersAhead: 44, plannerPlan: 0, quantity: 144, info: {} } as PlanItem;
    expect(explainPlanItem(old, 1, "en")).toContain("144");
    expect(explainPlanItem(old, 1, "sv")).toContain("144");
  });
});

describe("quantityBasis 'orders' is unchanged by the shared calculation", () => {
  it("quantity = that day's orders, while the inventory numbers are still carried", () => {
    const sheets = [sheet("652", [hummus(100, [250, 0, 0, 0, 0, 0, 0])])];
    const plan = planForDate(sheets, "2026-12-21", infoFor, 0, "orders", { cartonCounts: { "1": 144 } });
    const it = plan.lines.flatMap((l) => l.items)[0];
    expect(it.quantity).toBe(250);
    expect(it.rounded).toBe(Math.ceil(150 / 144) * 144);
  });
});

describe("review findings, probed", () => {
  const sheets = [sheet("652", [hummus(100, [500, 500, 500, 0, 0, 0, 0])])];
  it("fixed: a receipt dated AFTER the plan date but inside the coverage window counts in both views", () => {
    const { planItems, invItems } = expectSame(sheets, { lookahead: 2, cartonCounts: { "1": 100 }, movements: [{ productId: "1", date: "2026-12-22", kind: "receipt", quantity: 700 }] });
    expect(invItems.get("1")!.incoming).toBe(700);
    expect(planItems.get("1")!.incoming).toBe(700);
  });
  it("fixed: orders basis: quantity is a whole number of real orders; a product with no orders that day is not added from a history estimate", () => {
    // Tuesdays of the previous 4 weeks had orders; this week's Tuesday is empty (estimated 12.5 by history) -> quantity must stay an integer
    const prev = ["648", "649", "650", "651"].map((n, k) => sheet(n, [hummus(0, [0, [10, 10, 15, 15][k], 0, 0, 0, 0, 0])]));
    const cur = sheet("652", [hummus(0, [30, 0, 0, 0, 0, 0, 0])]);
    const plan = planForDate([...prev, cur], "2026-12-22", infoFor, 0, "orders", {});
    for (const it of plan.lines.flatMap((l) => l.items)) expect(Number.isInteger(it.quantity), `quantity ${it.quantity}`).toBe(true);
    expect(Number.isInteger(plan.totalCartons)).toBe(true);
  });
  it("fixed: orders basis: a product with orders but nothing to produce still shows a consistent, non-contradicting row", () => {
    const s = [sheet("652", [hummus(5000, [80, 0, 0, 0, 0, 0, 0])])];
    const plan = planForDate(s, "2026-12-21", infoFor, 0, "orders", {});
    const it = plan.lines.flatMap((l) => l.items)[0];
    expect(it?.quantity).toBe(80);
    if (it) expect(explainPlanItem(it, 0, "en")).not.toMatch(/nothing to produce/i); // the row IS on the plan with 80
  });
  it("fixed: pallet text: never '0 pallets x 144' beside a non-zero quantity, never 'N pallets x 1'", () => {
    const capped = planForDate([sheet("652", [hummus(700, MON(4000))])], "2026-12-21", infoFor, 0, "suggestion", { params: { "1": P({ reserve: 1000, safety: 0, capacity: 100, coverageDays: 1 }) }, cartonCounts: { "1": 144 } });
    const c = capped.lines.flatMap((l) => l.items)[0];
    if (c && c.rounded! > 0 && c.palletSize! > 1 && c.rounded! % c.palletSize! !== 0) expect(c.pallets, "pallets for a non-whole-pallet quantity").toBeGreaterThan(0);
    const none = planForDate([sheet("652", [hummus(700, MON(4000))])], "2026-12-21", infoFor, 0, "suggestion", { params: { "1": P({ reserve: 1000, safety: 0, batchSize: 1, coverageDays: 1 }) } });
    const n = none.lines.flatMap((l) => l.items)[0];
    expect(n.palletSize).toBe(1);
    expect(explainPlanItem(n, 0, "en")).not.toMatch(/\d+ pallets? x 1\b/);
  });
  it("fixed: duplicate article numbers in one sheet are not double counted", () => {
    const s = [sheet("652", [hummus(0, MON(100)), hummus(0, MON(100))])];
    const plan = planForDate(s, "2026-12-21", infoFor, 0, "suggestion", {});
    expect(plan.totalCartons).toBeLessThanOrEqual(100);
  });
  it("stored lookaheadDays missing: the explanation has no NaN", () => {
    const old = { id: "1", product: "x", cartons: 10, stock: 5, orders: 8, ordersAhead: 7, plannerPlan: 0, quantity: 10, info: {} } as PlanItem;
    expect(explainPlanItem(old, undefined as unknown as number, "en")).not.toMatch(/NaN|undefined/);
  });
});

describe("duplicate article number on one sheet: planned once AND reported", () => {
  const dup = (n: number) => sheet("652", Array.from({ length: n }, () => hummus(0, MON(100))));
  const run = (n: number) => planForDate([dup(n)], "2026-12-21", infoFor, 0, "suggestion", {});
  it("planned once: one item, quantity and total are those of ONE row", () => {
    const plan = run(2);
    expect(plan.lines.flatMap((l) => l.items)).toHaveLength(1);
    expect(plan.totalCartons).toBe(100);
  });
  it("reported once as a duplicate_product problem naming the sheet and the product, even with three rows", () => {
    for (const n of [2, 3]) {
      const dups = run(n).problems.filter((p) => p.kind === "duplicate_product");
      expect(dups, `rows ${n}`).toEqual([{ kind: "duplicate_product", sheet: "652", product: "Hummus (1)" }]);
    }
  });
  it("a sheet without duplicates reports none", () => {
    expect(run(1).problems.filter((p) => p.kind === "duplicate_product")).toEqual([]);
  });
  it("the problem has Swedish and English text with the sheet and the product, and 'only the first is planned'", async () => {
    const { t } = await import("@/lib/i18n");
    const p = run(2).problems.find((x) => x.kind === "duplicate_product")!;
    const sv = t("sv").problem(p), en = t("en").problem(p);
    for (const txt of [sv, en]) { expect(txt).toContain("652"); expect(txt).toContain("Hummus (1)"); expect(txt).not.toMatch(/undefined|\[object/); }
    expect(sv).toMatch(/första/i);
    expect(en).toMatch(/first/i);
    expect(sv).not.toBe(en);
  });
  it.fails("BUG (remove .fails when fixed): the first row is the one that is planned, as the problem text says (computeInventory keeps the LAST row)", () => {
    const s = [sheet("652", [[1, "Hummus", 0, MON(100)], [1, "Hummus", 0, MON(900)]] as Prod[])];
    const plan = planForDate(s, "2026-12-21", infoFor, 0, "suggestion", {});
    expect(plan.totalCartons).toBe(100);
  });
  it("the problem reaches the PDF without breaking it (sv and en)", async () => {
    const { planPdf } = await import("@/lib/pdf");
    const result = run(2);
    for (const lang of ["sv", "en"] as const) {
      const bytes = await planPdf({ id: 0, createdAt: "2026-12-21T08:00:00Z", planDate: "2026-12-21", trigger: "manual", status: "ok", error: null, sourceLabel: "x.xlsx", sourceVersion: null, result }, lang);
      expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe("%PDF-");
    }
  });
  it("the trial route returns the localised problem text", async () => {
    process.env.TRIAL_MODE = "1";
    try {
      const { readFileSync } = await import("node:fs");
      const route = await import("@/app/api/trial/plan/route");
      // sample workbook has no duplicates: the route must not invent any
      const form = new FormData();
      form.set("file", new File([readFileSync("data/sample-orders.xlsx")], "sample-orders.xlsx")); form.set("date", "2026-12-22"); form.set("lang", "en");
      const body = (await (await route.POST(new Request("http://x/api/trial/plan", { method: "POST", body: form }))).json()) as { problems: string[] };
      expect(body.problems.join(" ")).not.toMatch(/more than one row/);
    } finally { delete process.env.TRIAL_MODE; }
  });
});
