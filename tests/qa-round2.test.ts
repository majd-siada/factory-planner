// QA round 2 (PR #5): reserve always reduces availability, date-first picker, falafel/garlic defaults,
// and the rules that must stay as they are (empty-day estimate, count at START of date, carry-over).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { computeInventory } from "@/lib/inventory-model";
import { EMPTY_PARAMS, type Movement, type ProductParams } from "@/lib/inventory";
import { defaultsFromName, resolveInfo } from "@/lib/products";
import { planWithRegister } from "@/lib/plan-extras";
import { planFromUpload } from "@/lib/trial";
import { weekdayOf } from "@/lib/dates";
import { isDate } from "@/lib/inventory-service";
import type { Cell } from "@/lib/planning";
import { readFileSync } from "node:fs";

const P = (o: Partial<ProductParams>): ProductParams => ({ ...EMPTY_PARAMS, ...o });

// A full week sheet: header + one product row. days = Mon..Sun orders; inv = Inv. Jeeves (null = blank).
const DAYS = ["MÅN", "TIS", "ONS", "TOR", "FRE", "LÖR", "SÖN"];
function week(name: string, id: number, productName: string, inv: Cell, orders: number[], plan: number[] = []) {
  const header: Cell[] = ["Artikelnr", "Artikel"], row: Cell[] = [id, productName];
  DAYS.forEach((d, i) => {
    if (i === 0) { header.push("Inv. Jeeves"); row.push(inv); }
    if (i < 5) { header.push("Ordersum."); row.push(0); }
    header.push("Saldo", `Plan ${d}`, "K"); row.push(0, plan[i] ?? 0, orders[i] ?? 0);
  });
  return { name, rows: [header, row] as Cell[][] };
}
const base = { movements: [] as Movement[], params: {} as Record<string, ProductParams>, defaultCoverageDays: 1, horizonDays: 3 };
const calc = (sheets: ReturnType<typeof week>[], date: string, params: Record<string, ProductParams> = {}, movements: Movement[] = []) =>
  computeInventory({ ...base, sheets, date, params, movements }).items[0];

describe("reserve always reduces available (worked example)", () => {
  // Monday 2026-12-21: reserve 1000, on hand 700, orders 4000, coverage 1 day, no safety, no rounding.
  const sheets = [week("652", 1, "Hummus", 700, [4000, 0, 0, 0, 0, 0, 0])];
  const params = { "1": P({ reserve: 1000, safety: 0, batchSize: 1, coverageDays: 1 }) };

  it("available = on hand - reserve = -300; position = -300; requirement = 4000 - (-300) = 4300", () => {
    const i = calc(sheets, "2026-12-21", params);
    expect(i.onHand).toBe(700);
    expect(i.available).toBe(-300);
    expect(i.position).toBe(-300);
    expect(i.netRequirement).toBe(4300);
    expect(i.recommended).toBe(4300);
  });
  it("the explanation shows the numbers behind it", () => {
    const nums = (calc(sheets, "2026-12-21", params).explanation.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
    for (const n of [-300, 4000, 4300]) expect(nums, calc(sheets, "2026-12-21", params).explanation).toContain(n);
  });
  it("without a reserve the same product needs 3300", () => {
    const i = calc(sheets, "2026-12-21", { "1": P({ safety: 0, batchSize: 1, coverageDays: 1 }) });
    expect(i).toMatchObject({ available: 700, position: 700, netRequirement: 3300 });
  });
  it("position = available + incoming (a receipt in the coverage window adds back)", () => {
    const i = calc(sheets, "2026-12-21", params, [{ productId: "1", date: "2026-12-21", kind: "receipt", quantity: 500 }]);
    expect(i).toMatchObject({ available: -300, incoming: 500, position: 200, netRequirement: 3800 });
  });
  it("reserve above on hand with no orders still shows negative availability and a requirement of the shortfall", () => {
    const i = calc([week("652", 1, "Hummus", 700, [0, 0, 0, 0, 0, 0, 0])], "2026-12-21", params);
    expect(i).toMatchObject({ available: -300, position: -300, netRequirement: 300 });
  });
  it("reserve 0 or empty changes nothing; reserve equal to on hand gives zero available", () => {
    expect(calc(sheets, "2026-12-21", { "1": P({ reserve: 0, batchSize: 1, coverageDays: 1, safety: 0 }) }).available).toBe(700);
    expect(calc(sheets, "2026-12-21", { "1": P({ reserve: 700, batchSize: 1, coverageDays: 1, safety: 0 }) }).available).toBe(0);
  });
  it("totals add up the same way (available sums per product)", () => {
    const r = computeInventory({ ...base, sheets, date: "2026-12-21", params });
    expect(r.totals.available).toBe(-300);
    expect(r.totals.reserve).toBe(1000);
    expect(r.totals.onHand).toBe(700);
  });
  it("the projection starts from available, so the shortage shows today", () => {
    const i = calc(sheets, "2026-12-21", params);
    expect(i.series.stock[0]).toBe(-300 - 4000);
    expect(i.shortageDate).toBe("2026-12-21");
  });
  it("the reserve is not part of the target and not double counted when position is already negative", () => {
    const i = calc(sheets, "2026-12-21", params);
    expect(i.target).toBe(4000);
  });
});

describe("rules that must stay as they are", () => {
  it("a count applies at the START of its date: that day's production is not in it", () => {
    const sheets = [week("652", 1, "A", 100, [10, 10, 10, 10, 10, 10, 10])];
    const moves: Movement[] = [
      { productId: "1", date: "2026-12-22", kind: "count", quantity: 500 },
      { productId: "1", date: "2026-12-22", kind: "production", quantity: 50 },
    ];
    const onTue = calc(sheets, "2026-12-22", {}, moves);
    expect(onTue.onHand).toBe(500);
    expect(calc(sheets, "2026-12-23", {}, moves).onHand).toBe(500 + 50 - 10);
  });
  it("an empty day is estimated by the same weekday's average over the last 4 weeks", () => {
    // Tuesdays of weeks 48..51 had 100, 200, 300, 400; week 52's Tuesday is not filled in yet.
    const sheets = ["648", "649", "650", "651"].map((n, k) => week(n, 1, "A", 0, [0, (k + 1) * 100, 0, 0, 0, 0, 0]))
      .concat([week("652", 1, "A", 0, [50, 0, 0, 0, 0, 0, 0])]);
    const i = calc(sheets, "2026-12-22", { "1": P({ coverageDays: 1, safety: 0, batchSize: 1 }) });
    expect(i.forecast.days[0]).toMatchObject({ date: "2026-12-22", source: "history", orders: 250 });
    expect(i.forecast.estimated).toBe(250);
  });
  it("only the last 4 weeks count (an older outlier is ignored)", () => {
    const old = week("647", 1, "A", 0, [0, 9000, 0, 0, 0, 0, 0]);
    const sheets = [old, ...["648", "649", "650", "651"].map((n) => week(n, 1, "A", 0, [0, 100, 0, 0, 0, 0, 0])), week("652", 1, "A", 0, [50, 0, 0, 0, 0, 0, 0])];
    expect(calc(sheets, "2026-12-22", { "1": P({ coverageDays: 1, safety: 0, batchSize: 1 }) }).forecast.estimated).toBe(100);
  });
  it("end stock of the previous week carries over when next week's Inv. Jeeves is blank", () => {
    const sheets = [week("652", 1, "A", 100, [10, 10, 10, 10, 10, 10, 10]), week("653", 1, "A", null, [0, 0, 0, 0, 0, 0, 0])];
    expect(calc(sheets, "2026-12-28").onHand).toBe(30);
  });
});

describe("date-first picker: any date, weekday is derived", () => {
  const sample = () => new File([readFileSync("data/sample-orders.xlsx")], "sample-orders.xlsx");
  const sheetFor = (date: string) => {
    const sheets = ["652", "653", "701", "501", "053", "2521", "151"].map((n) => week(n, 1, "A", 10, [1, 1, 1, 1, 1, 1, 1]));
    return planWithRegister(sheets, date, (p) => resolveInfo({}, p.id, p.name), 1, "suggestion", {});
  };
  it.each([
    ["2026-12-22", 2, "652"], ["2026-12-27", 0, "652"], // Sunday still belongs to week 52
    ["2026-12-28", 1, "653"], ["2026-12-31", 4, "653"], ["2027-01-01", 5, "653"], ["2027-01-03", 0, "653"], // ISO week 53 of 2026
    ["2027-01-04", 1, "701"],
    ["2024-12-30", 1, "501"], // Monday: ISO week 1 of 2025
    ["2021-01-03", 0, "053"], // Sunday: ISO week 53 of 2020
  ])("%s -> weekday %i, sheet %s found", (date, weekday, sheet) => {
    const r = sheetFor(date);
    expect(r).toMatchObject({ date, weekday, sheet: { name: sheet, found: true } });
    expect(weekdayOf(date)).toBe(weekday);
  });
  it("a date with no sheet in the file says so, with the sheet it looked for", () => {
    expect(sheetFor("2027-02-10").sheet).toEqual({ name: "706", found: false });
    expect(sheetFor("2027-02-10").problems).toEqual([{ kind: "sheet_missing", sheet: "706" }]);
  });
  it("the same weekday as today is allowed: no same-weekday rule (planning for today works)", async () => {
    const now = new Date("2026-12-21T09:00:00Z"); // Monday
    const run = await planFromUpload(sample(), "2026-12-21", null, now, "{}");
    expect(run.planDate).toBe("2026-12-21");
    expect(run.result).toMatchObject({ date: "2026-12-21", weekday: 1 });
  });
  it("a past date works too (testing an old file)", async () => {
    const run = await planFromUpload(sample(), "2026-12-14", null, new Date("2026-12-21T09:00:00Z"), "{}");
    expect(run.result).toMatchObject({ date: "2026-12-14", weekday: 1 });
    expect(run.result!.sheet).toMatchObject({ name: "651", found: true });
  });
  it("without a date the default is tomorrow in Stockholm time (also across midnight and new year)", async () => {
    const at = async (iso: string) => (await planFromUpload(sample(), null, null, new Date(iso), "{}")).planDate;
    expect(await at("2026-12-21T09:00:00Z")).toBe("2026-12-22");
    expect(await at("2026-12-21T23:30:00Z")).toBe("2026-12-23"); // already 22 Dec in Sweden
    expect(await at("2026-12-31T22:30:00Z")).toBe("2027-01-01"); // 23:30 on 31 Dec in Sweden: tomorrow is 1 Jan
    expect(await at("2026-12-31T23:30:00Z")).toBe("2027-01-02"); // already 1 Jan 00:30 in Sweden
  });
  it("a date that is not a real calendar day is rejected with invalid_date (400), never planned", async () => {
    for (const bad of ["2026-02-30", "2026-13-01", "2026-00-10", "26-12-21", "tomorrow", "2026-12-21T10:00", "2026-1-5"]) {
      await expect(planFromUpload(sample(), bad, null, new Date("2026-12-21T09:00:00Z"), "{}"), bad).rejects.toThrow("invalid_date");
    }
  });
});

describe("falafel and garlic defaults", () => {
  const d = (n: string) => defaultsFromName(n);
  it("falafel: a 2x2 pack is Large, everything else Small", () => {
    expect(d("Falafel Fryst 2kgx2")).toMatchObject({ line: 2, group: "Large" });
    expect(d("Falafel Original 200gx6")).toMatchObject({ line: 2, group: "Small" });
    expect(d("Falafel 500g")).toMatchObject({ line: 2, group: "Small" });
    expect(d("Falafel Fryst 1kgx6")).toMatchObject({ line: 2, group: "Small" });
  });
  it("a register value beats the default group", () => {
    expect(resolveInfo({ "1": { group: "Small" } }, "1", "Falafel Fryst 2kgx2").group).toBe("Small");
  });
  it("garlic: Vitlök Pressad on line 2, Toum on line 1", () => {
    expect(d("Vitlök Pressad Färsk 1kgx2").line).toBe(2);
    expect(d("Toum 1kgx6").line).toBe(1);
    expect(d("Sevan Toum Original 250g").line).toBe(1);
  });
  it("hummus defaults are unchanged", () => {
    expect(d("Hummus Original 150gx6").group).toBe("Small");
    expect(d("Hummus Original 275gx6").group).toBe("Medium/Large");
    expect(d("Hummus Original 10kg").flexible).toBeUndefined(); // the default "10 kg is flexible" rule was removed
  });
});

describe("batch rounding: whole pallets from cartons per pallet (cartonCount)", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "qa-r2b-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  type Svc = typeof import("@/lib/inventory-service");
  let db: typeof import("@/lib/db"), svc: Svc;
  const item = async () => (await svc.loadInventory("2026-12-22", 7)).items.find((i) => i.id === "100101")!;
  const setup = async () => {
    process.env.DB_FILE = path.join(dir, "t.db");
    process.env.ORDERS_FILE = path.join(process.cwd(), "data", "sample-orders.xlsx");
    process.env.DISABLE_SCHEDULER = "1";
    db = await import("@/lib/db"); svc = await import("@/lib/inventory-service");
  };

  it("need is rounded UP to whole pallets of cartonCount (e.g. need 4300, 144 per pallet -> 4320)", async () => {
    await setup();
    const base = await item();
    // force a requirement: reserve = on hand + 300 makes available negative
    db.saveParams("100101", { reserve: base.onHand + 300, safety: 0, batchSize: null });
    db.saveRegister({ "100101": { line: 1 } });
    const noPallet = await item();
    const need = noPallet.netRequirement;
    expect(need).toBeGreaterThan(144);
    db.saveRegister({ "100101": { line: 1, cartonCount: 144 } });
    const i = await item();
    expect(i.netRequirement).toBe(need);
    expect(i.recommended % 144).toBe(0);
    expect(i.recommended).toBe(Math.ceil(need / 144) * 144);
    expect(i.batches).toBe(i.recommended / 144);
    expect(i.params.batchSize).toMatchObject({ value: 144, assumed: false });
    expect(i.explanation).toContain(String(i.recommended));
  });
  it("exactly a whole number of pallets needs no extra pallet; zero need makes nothing", async () => {
    await setup();
    const base = await item();
    db.saveRegister({ "100101": { line: 1, cartonCount: 100 } });
    db.saveParams("100101", { reserve: base.onHand, safety: 0, batchSize: null });
    const i = await item();
    expect(i.recommended).toBe(Math.ceil(i.netRequirement / 100) * 100);
    db.saveParams("100101", { reserve: 0 });
    const none = await item();
    if (none.netRequirement === 0) expect(none.recommended).toBe(0);
  });
  it("an empty cartonCount falls back to the data-derived batch size, flagged assumed", async () => {
    await setup();
    db.saveRegister({ "100101": { line: 1 } });
    db.saveParams("100101", { batchSize: null });
    const i = await item();
    expect(i.params.batchSize.assumed).toBe(true);
    expect(i.params.batchSize.value).toBeGreaterThanOrEqual(1);
  });
  it("an explicit batchSize override beats cartonCount", async () => {
    await setup();
    const base = await item();
    db.saveRegister({ "100101": { line: 1, cartonCount: 144 } });
    db.saveParams("100101", { reserve: base.onHand + 300, batchSize: 100 });
    const i = await item();
    expect(i.params.batchSize).toMatchObject({ value: 100, assumed: false });
    expect(i.recommended % 100).toBe(0);
    expect(i.recommended).toBe(Math.ceil(i.netRequirement / 100) * 100);
  });
  it("cartonCount 1 means no rounding; clearing the cell goes back to the fallback", async () => {
    await setup();
    const base = await item();
    db.saveParams("100101", { reserve: base.onHand + 300, batchSize: null });
    db.saveRegister({ "100101": { line: 1, cartonCount: 1 } });
    const one = await item();
    expect(one.recommended).toBe(one.netRequirement);
    db.saveRegister({ "100101": { line: 1 } });
    expect((await item()).params.batchSize.assumed).toBe(true);
  });
});

describe("POST /api/trial/plan: odd date inputs and falafel spec variants", () => {
  const send = async (fields: Record<string, string>, file = true) => {
    process.env.TRIAL_MODE = "1";
    try {
      const route = await import("@/app/api/trial/plan/route");
      const form = new FormData();
      if (file) form.set("file", new File([readFileSync("data/sample-orders.xlsx")], "sample-orders.xlsx"));
      for (const [k, v] of Object.entries(fields)) form.set(k, v);
      return await route.POST(new Request("http://x/api/trial/plan", { method: "POST", body: form }));
    } finally { delete process.env.TRIAL_MODE; }
  };
  it("a valid date plans for that date and answers with its title", async () => {
    const r = await send({ date: "2026-12-22", lang: "en" });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { title: string }).title).toContain("22");
  });
  it("blank or missing date uses the default (tomorrow), not an error", async () => {
    for (const date of ["", "   "]) expect((await send({ date })).status, JSON.stringify(date)).toBe(200);
    expect((await send({})).status).toBe(200);
  });
  it("impossible, malformed or hostile dates answer 400 invalid_date (never 500, never planned)", async () => {
    for (const date of ["2026-02-30", "2026-13-01", "2026-00-00", "10000-01-01", "2026-12-22T00:00:00Z", "2026/12/22", "22-12-2026", "'; DROP TABLE x;--", "<script>", "NaN", "null", "2026-12-22\n2026-12-23", "９９９９-01-01"]) {
      const r = await send({ date });
      expect([r.status, ((await r.json().catch(() => ({}))) as { error?: string }).error], JSON.stringify(date)).toEqual([400, "invalid_date"]);
    }
  });
  it("plan dates are limited to years 2000-2100", async () => {
    for (const date of ["0000-01-01", "1999-12-31", "2101-01-01"]) expect((await send({ date })).status, date).toBe(400);
    for (const date of ["2000-01-01", "2100-12-31"]) expect((await send({ date })).status, date).toBe(200);
  });
  it("a date far outside the workbook is fine: plan opens with the sheet-missing problem", async () => {
    const r = await send({ date: "2035-06-15", lang: "en" });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { problems: string[] }).problems.join(" ")).toMatch(/1124|sheet|tab/i);
  });
  it("a leftover weekday field is ignored (date-first)", async () => {
    const r = await send({ date: "2026-12-22", weekday: "5", lang: "en" });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { title: string }).title).toContain("22");
  });
  it("no file is 400 no_file", async () => {
    const r = await send({ date: "2026-12-22" }, false);
    expect([r.status, ((await r.json()) as { error: string }).error]).toEqual([400, "no_file"]);
  });
  it.each([
    ["Falafel Fryst 2kgx2", "Large"], ["falafel fryst 2KGX2", "Large"], ["Falafel Original 200gx6", "Small"], ["Falafel Fryst 2kgx6", "Small"],
    ["Falafel Fryst 20kgx2", "Small"], ["Falafel Fryst 1kgx2", "Small"], ["Falafel", "Small"],
  ])("%s -> %s", (name, group) => expect(defaultsFromName(name).group).toBe(group));
  it("a non-falafel 2kgx2 product does not get the falafel group", () => {
    expect(defaultsFromName("Tahinisås 2kgx2").group).not.toBe("Large");
    expect(defaultsFromName("Hummus Original 2kgx2").group).not.toBe("Large"); // hummus keeps its own size rule
  });
});

describe("pallet rounding through computeInventory (cartonCounts)", () => {
  // Monday: on hand 700, reserve 1000, orders 4000 -> need 4300.
  const sheets = [week("652", 1, "Hummus", 700, [4000, 0, 0, 0, 0, 0, 0])];
  const run = (cartonCounts: Record<string, number>, params: ProductParams, movements: Movement[] = []) =>
    computeInventory({ ...base, sheets, date: "2026-12-21", params: { "1": params }, movements, cartonCounts } as Parameters<typeof computeInventory>[0]).items[0];
  const P1 = P({ reserve: 1000, safety: 0, coverageDays: 1 });

  it("worked example: need 4300, 144 per pallet -> 4320 = 30 pallets, source register, not assumed", () => {
    const i = run({ "1": 144 }, P1);
    expect(i).toMatchObject({ netRequirement: 4300, recommended: 4320, batches: 30 });
    expect(i.params.batchSize).toMatchObject({ value: 144, assumed: false, source: "register" });
    expect(i.explanation).toContain("4300");
    expect(i.explanation).toContain("4320");
    expect(i.explanation).toMatch(/30 pallet/);
  });
  it("an exact multiple adds no pallet; one carton over adds a whole pallet", () => {
    expect(run({ "1": 4300 }, P1).recommended).toBe(4300);
    expect(run({ "1": 4299 }, P1).recommended).toBe(8598);
    expect(run({ "1": 100 }, P1).recommended).toBe(4300);
    expect(run({ "1": 101 }, P1).recommended).toBe(4343);
  });
  it("cartonCount 0 or missing is ignored: data-derived batch, assumed", () => {
    for (const cc of [{ "1": 0 }, {}, { "1": NaN }, { "1": -5 }]) {
      const i = run(cc as Record<string, number>, P1);
      expect(i.params.batchSize.assumed, JSON.stringify(cc)).toBe(true);
      expect(i.params.batchSize.source).toBe("default");
      expect(i.recommended).toBeGreaterThanOrEqual(i.netRequirement);
    }
  });
  it("an explicit batchSize setting wins over the register's cartonCount (source setting)", () => {
    const i = run({ "1": 144 }, { ...P1, batchSize: 100 });
    expect(i.params.batchSize).toMatchObject({ value: 100, assumed: false, source: "setting" });
    expect(i.recommended).toBe(4300);
  });
  it("capacity below one pallet gives a cap that never exceeds capacity", () => {
    const i = run({ "1": 144 }, { ...P1, capacity: 100 });
    expect(i.recommended).toBeLessThanOrEqual(144);
    expect(i.recommended).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(i.batches)).toBe(true);
  });
  it("capacity of several pallets is capped in whole pallets", () => {
    const i = run({ "1": 144 }, { ...P1, capacity: 1000 });
    expect(i.recommended).toBe(864); // 6 pallets
    expect(i.recommended % 144).toBe(0);
    expect(i.batches).toBe(6);
  });
  it("with a receipt in the window the need drops before rounding", () => {
    const i = run({ "1": 144 }, P1, [{ productId: "1", date: "2026-12-21", kind: "receipt", quantity: 500 }]);
    expect(i.netRequirement).toBe(3800);
    expect(i.recommended).toBe(Math.ceil(3800 / 144) * 144); // 3888
  });
  it("no need means no pallet", () => {
    const i = computeInventory({ ...base, sheets: [week("652", 1, "Hummus", 5000, [10, 0, 0, 0, 0, 0, 0])], date: "2026-12-21", params: { "1": P({ safety: 0, coverageDays: 1 }) }, movements: [], cartonCounts: { "1": 144 } } as Parameters<typeof computeInventory>[0]).items[0];
    expect(i).toMatchObject({ netRequirement: 0, recommended: 0, batches: 0 });
  });
  it("Swedish explanation uses pallar", async () => {
    const { explain } = await import("@/lib/inventory");
    const sv = explain({ position: -300, onHand: 700, reserved: 0, incoming: 0, coverageDays: 1, forecast: 4000, forecastConfirmed: 4000, forecastEstimated: 0, safety: 0, target: 4000, net: 4300, recommended: 4320, batchSize: 144, capped: false, reserve: 1000 } as Parameters<typeof explain>[0], "sv");
    expect(sv).toMatch(/30 pallar/);
    expect(sv).toContain("4320");
  });
});
