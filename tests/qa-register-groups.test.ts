// QA: production groups, upload check and day picker. Pure functions, made-up data.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chooseGroups, groupNamesByLine } from "@/lib/groups";
import { compareRegister } from "@/lib/register-check";
import { factoryNow, suggestDate, weekdayOf } from "@/lib/dates";
import { planWithRegister } from "@/lib/plan-extras";
import { planFromUpload, RegisterInvalidError } from "@/lib/trial";
import { parseWorkbook } from "@/lib/order-source";
import { resolveInfo, sanitizeRegister, type ProductInfo, type Register } from "@/lib/products";
import type { PlanItem } from "@/lib/planning";

const item = (id: string, quantity: number, info: ProductInfo): PlanItem => ({ id, product: `P${id}`, cartons: quantity, stock: 0, orders: quantity, ordersAhead: 0, plannerPlan: 0, quantity, info });
const reg = (...rows: [string, ProductInfo][]): Register => Object.fromEntries(rows);

// Line 1 hummus: Small / Medium/Large, plus a flexible 10 kg that never decides.
const H = {
  s1: ["1", { line: 1, group: "Small" }], s2: ["2", { line: 1, group: "Small" }],
  l1: ["3", { line: 1, group: "Medium/Large" }], l2: ["4", { line: 1, group: "Medium/Large" }],
  kg10: ["5", { line: 1, group: "Medium/Large", flexible: true }],
} as const satisfies Record<string, [string, ProductInfo]>;
const R1 = reg(...Object.values(H));
const mk = (id: string, q: number) => { const [, info] = Object.values(H).find(([i]) => i === id)!; return item(id, q, info); };
const ids = (xs: PlanItem[]) => xs.map((i) => i.id).sort();

describe("chooseGroups: hummus line 1", () => {
  it("small-dominant day: only Small + flexible 10 kg; the other group goes to needsManualAdd", () => {
    const r = chooseGroups([mk("1", 300), mk("2", 100), mk("3", 120), mk("5", 50)], R1);
    expect(r.perLine.find((l) => l.line === 1)).toMatchObject({ chosen: "Small", overridden: false });
    expect(ids(r.planItems)).toEqual(["1", "2", "5"]);
    expect(ids(r.needsManualAdd)).toEqual(["3"]);
  });
  it("large-dominant day: Medium/Large + flexible; Small needs manual add", () => {
    const r = chooseGroups([mk("1", 50), mk("3", 300), mk("4", 100), mk("5", 10)], R1);
    expect(r.perLine[0].chosen).toBe("Medium/Large");
    expect(ids(r.planItems)).toEqual(["3", "4", "5"]);
    expect(ids(r.needsManualAdd)).toEqual(["1"]);
  });
  it("the requirement is the SUM per group, not the biggest single product", () => {
    const r = chooseGroups([mk("1", 100), mk("2", 100), mk("3", 150)], R1); // Small 200 vs Large 150
    expect(r.perLine[0].chosen).toBe("Small");
    expect(r.perLine[0].candidates).toEqual([{ group: "Small", requirement: 200 }, { group: "Medium/Large", requirement: 150 }]);
  });
  it("tie keeps the first-named group", () => {
    expect(chooseGroups([mk("3", 100), mk("1", 100)], reg(H.s1, H.l1)).perLine[0].chosen).toBe("Small");
  });
  it("BUG#R1 (fixed): 'first named' follows the register rows' order, not the numeric article number", () => {
    // Register is a plain object keyed by article number: integer-like keys iterate in ASCENDING NUMERIC order,
    // whatever order the rows were written in, so a row listed first (id 3) is named after id 1.
    // the row order is passed explicitly (4th argument): row "3" is listed first, so its group is named first
    expect(chooseGroups([mk("3", 100), mk("1", 100)], reg(H.l1, H.s1), {}, ["3", "1"]).perLine[0].chosen).toBe("Medium/Large");
    expect(chooseGroups([mk("3", 100), mk("1", 100)], reg(H.l1, H.s1), {}, ["1", "3"]).perLine[0].chosen).toBe("Small");
    expect(chooseGroups([mk("3", 100), mk("1", 100)], reg(H.l1, H.s1)).perLine[0].chosen).toBe("Small"); // no order given: ascending article number
  });
  it("a huge flexible 10 kg never decides the group", () => {
    const r = chooseGroups([mk("1", 10), mk("3", 5), mk("5", 100000)], R1);
    expect(r.perLine[0].chosen).toBe("Small");
    expect(r.perLine[0].candidates.map((c) => c.group)).not.toContain("flexible");
    expect(ids(r.planItems)).toContain("5");
  });
  it("only flexible items with a requirement: no group chosen, flexible still planned", () => {
    const r = chooseGroups([mk("5", 40)], R1);
    expect(r.perLine[0].chosen).toBeNull();
    expect(ids(r.planItems)).toEqual(["5"]);
    expect(r.needsManualAdd).toEqual([]);
  });
  it("no requirement at all: nothing chosen, nothing planned, nothing to add", () => {
    const r = chooseGroups([], R1);
    expect(r).toMatchObject({ planItems: [], needsManualAdd: [] });
    expect(r.perLine.every((l) => l.chosen === null)).toBe(true);
  });
  it("manual override picks the other group; the planner's pick wins over the largest", () => {
    const r = chooseGroups([mk("1", 300), mk("3", 100)], R1, { 1: "Medium/Large" });
    expect(r.perLine[0]).toMatchObject({ chosen: "Medium/Large", overridden: true });
    expect(ids(r.planItems)).toEqual(["3"]);
    expect(ids(r.needsManualAdd)).toEqual(["1"]);
  });
  it("an unknown override name is ignored (no empty plan from a typo)", () => {
    const r = chooseGroups([mk("1", 300), mk("3", 100)], R1, { 1: "Huge" });
    expect(r.perLine[0]).toMatchObject({ chosen: "Small", overridden: false });
  });
  it("an override for line 2 does not touch line 1", () => {
    const r = chooseGroups([mk("1", 300), mk("3", 100)], R1, { 2: "Small" });
    expect(r.perLine.find((l) => l.line === 1)!.chosen).toBe("Small");
  });
  it("PROPERTY: nothing is added or dropped silently (planItems + needsManualAdd = every item with a requirement)", () => {
    let seed = 7; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let t = 0; t < 300; t++) {
      const items = ["1", "2", "3", "4", "5"].filter(() => rnd(3) > 0).map((id) => mk(id, rnd(4) === 0 ? 0 : rnd(500)));
      const ov = rnd(3) === 0 ? { 1: ["Small", "Medium/Large", "nope"][rnd(3)] } : {};
      const r = chooseGroups(items, R1, ov);
      const withReq = items.filter((i) => i.quantity > 0).map((i) => i.id).sort();
      const out = [...r.planItems.filter((i) => i.quantity > 0), ...r.needsManualAdd].map((i) => i.id).sort();
      expect(out, JSON.stringify({ items: items.map((i) => [i.id, i.quantity]), ov })).toEqual(withReq);
      expect(ids(r.planItems).filter((id) => ids(r.needsManualAdd).includes(id))).toEqual([]);
    }
  });
});

describe("chooseGroups: falafel + garlic (line 2), sauce and repack (no groups)", () => {
  const R2 = reg(["10", { line: 2, group: "Large" }], ["11", { line: 2, group: "Small" }], ["12", { line: 2, group: "Large" }]); // 12 = garlic, runs with Large falafel
  it("garlic counts toward its own group's sum and comes with that group", () => {
    const items = [item("10", 100, R2["10"]), item("11", 150, R2["11"]), item("12", 120, R2["12"])];
    const r = chooseGroups(items, R2);
    expect(r.perLine.find((l) => l.line === 2)).toMatchObject({ chosen: "Large" }); // 100 + 120 > 150
    expect(ids(r.planItems)).toEqual(["10", "12"]);
    expect(ids(r.needsManualAdd)).toEqual(["11"]);
  });
  it("lines 3 and 4, and items without a group, are always planned", () => {
    const R = reg(["20", { line: 3 }], ["21", { line: 4 }], ["22", { line: 1 }], ["23", { line: 3, group: "Small" }]);
    const items = Object.entries(R).map(([id, info]) => item(id, 10, info));
    const r = chooseGroups(items, { ...R, ...R1, "22": { line: 1 } });
    expect(ids(r.planItems)).toEqual(["20", "21", "22", "23"]);
    expect(r.needsManualAdd).toEqual([]);
  });
  it("lines 1 and 2 are chosen independently on the same day", () => {
    const R = reg(H.s1, H.l1, ["10", { line: 2, group: "Large" }], ["11", { line: 2, group: "Small" }]);
    const r = chooseGroups([mk("1", 10), mk("3", 50), item("10", 5, R["10"]), item("11", 80, R["11"])], R);
    expect(r.perLine.map((l) => [l.line, l.chosen])).toEqual([[1, "Medium/Large"], [2, "Small"]]);
  });
  it("groupNamesByLine omits lines without groups", () => {
    expect(groupNamesByLine(reg(H.s1, H.l1, ["20", { line: 3, group: "X" }]))).toEqual([{ line: 1, names: ["Small", "Medium/Large"] }]);
  });
  it("BUG#R1 (fixed): groupNamesByLine lists names in register row order", () => {
    expect(groupNamesByLine(reg(H.l1, H.s1), ["3", "1"])).toEqual([{ line: 1, names: ["Medium/Large", "Small"] }]);
    expect(groupNamesByLine(reg(H.l1, H.s1))).toEqual([{ line: 1, names: ["Small", "Medium/Large"] }]); // default: ascending article number
  });
});

describe("hummus defaults by size (via resolveInfo)", () => {
  const g = (n: string) => resolveInfo({}, "1", n);
  it("<=200 g Small, >=275 g Medium/Large, 10 kg flexible, 201-274 none", () => {
    expect(g("Hummus Original 150gx6").group).toBe("Small");
    expect(g("Hummus Original 200gx6").group).toBe("Small");
    expect(g("Hummus Original 275gx6").group).toBe("Medium/Large");
    expect(g("Hummus Original 2,5kg").group).toBe("Medium/Large");
    expect(g("Hummus Original 10kg")).toMatchObject({ flexible: true });
    expect(g("Hummus Original 250gx6").group).toBeUndefined();
  });
  it("a register value beats the default", () => expect(resolveInfo({ "1": { group: "Small" } }, "1", "Hummus Original 275gx6").group).toBe("Small"));
});

describe("compareRegister (upload check)", () => {
  const sheet = [{ id: "1", name: "A" }, { id: "2", name: "B" }, { id: "3", name: "C" }];
  it("flags products not in the register as unknown, with a row link", () => {
    const r = compareRegister(sheet, reg(["1", { line: 3, allergen: "x" }]));
    expect(r.unknown.map((u) => u.id)).toEqual(["2", "3"]);
    expect(r.unknown[0].registerRowLink).toBe("/register#row-2");
    expect(r.incomplete).toEqual([]);
  });
  it("flags an empty required cell (line, allergen) and names the missing fields", () => {
    const r = compareRegister([sheet[0]], reg(["1", { allergen: "" }]));
    expect(r.incomplete).toEqual([expect.objectContaining({ id: "1", missing: expect.arrayContaining(["line", "allergen"]) })]);
  });
  it("a group is required on lines 1 and 2 only, never for flexible or lines 3/4", () => {
    const base = { allergen: "Sesam" };
    expect(compareRegister([sheet[0]], reg(["1", { ...base, line: 1 }])).incomplete[0].missing).toEqual(["group"]);
    expect(compareRegister([sheet[0]], reg(["1", { ...base, line: 2 }])).incomplete[0].missing).toEqual(["group"]);
    for (const line of [3, 4] as const) expect(compareRegister([sheet[0]], reg(["1", { ...base, line }])).incomplete).toEqual([]);
    expect(compareRegister([sheet[0]], reg(["1", { ...base, line: 1, flexible: true }])).incomplete).toEqual([]);
    expect(compareRegister([sheet[0]], reg(["1", { ...base, line: 1, group: "Small" }])).incomplete).toEqual([]);
  });
  it("a complete register gives no flags; an empty register flags everything unknown", () => {
    expect(compareRegister(sheet, reg(...sheet.map((p) => [p.id, { line: 3, allergen: "x" }] as [string, ProductInfo])))).toEqual({ unknown: [], incomplete: [] });
    expect(compareRegister(sheet, {}).unknown).toHaveLength(3);
    expect(compareRegister([], {})).toEqual({ unknown: [], incomplete: [] });
  });
  it("whitespace-only allergen from the browser counts as empty (after sanitising, as the trial does)", () => {
    const clean = sanitizeRegister({ "1": { line: 3, allergen: "   " } });
    expect(compareRegister([sheet[0]], clean).incomplete).toHaveLength(1);
  });
});

describe("day picker: weekday -> date", () => {
  it("picking a weekday gives the first such day AFTER today", () => {
    // 2026-12-21 is a Monday
    expect(weekdayOf("2026-12-21")).toBe(1);
    expect(suggestDate("2026-12-21", 2)).toBe("2026-12-22"); // Monday picks Tuesday = tomorrow
    expect(suggestDate("2026-12-21", 1)).toBe("2026-12-28"); // picking today's weekday means next week, never today
    expect(suggestDate("2026-12-21", 0)).toBe("2026-12-27"); // Sunday
    expect(suggestDate("2026-12-21", 6)).toBe("2026-12-26"); // Saturday
  });
  it("crosses the week and year boundaries", () => {
    expect(suggestDate("2026-12-31", 1)).toBe("2027-01-04");
    expect(suggestDate("2026-12-31", 5)).toBe("2027-01-01");
    expect(suggestDate("2027-12-31", 4)).toBe("2028-01-06");
    expect(suggestDate("2028-02-28", 2)).toBe("2028-02-29"); // leap day
    expect(suggestDate("2028-02-29", 3)).toBe("2028-03-01");
  });
  it("every weekday from every start lands 1..7 days later on the right weekday", () => {
    let d = "2026-12-14";
    for (let i = 0; i < 60; i++) {
      for (let wd = 0; wd < 7; wd++) {
        const s = suggestDate(d, wd);
        const gap = (Date.parse(s) - Date.parse(d)) / 86400000;
        expect(weekdayOf(s)).toBe(wd);
        expect(gap).toBeGreaterThanOrEqual(1);
        expect(gap).toBeLessThanOrEqual(7);
      }
      d = new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10);
    }
  });
  it("rejects invalid weekdays and dates", () => {
    expect(() => suggestDate("2026-12-21", 7)).toThrow();
    expect(() => suggestDate("2026-12-21", -1)).toThrow();
    expect(() => suggestDate("21/12/2026", 1)).toThrow();
  });
  it("uses Stockholm time: 23:30 UTC on 31 Dec is already 1 Jan in Sweden", () => {
    expect(factoryNow(new Date("2026-12-31T23:30:00Z")).date).toBe("2027-01-01");
    expect(suggestDate(factoryNow(new Date("2026-12-31T23:30:00Z")).date, 5)).toBe("2027-01-08");
    expect(factoryNow(new Date("2026-07-15T22:30:00Z")).date).toBe("2026-07-16"); // summer time (UTC+2)
    expect(factoryNow(new Date("2026-12-21T22:30:00Z")).date).toBe("2026-12-21"); // winter: 23:30 local
    expect(factoryNow(new Date("2026-12-21T23:30:00Z")).date).toBe("2026-12-22");
  });
});

describe("plan with register: sheet found or not", () => {
  const sample = readFileSync("data/sample-orders.xlsx");
  it("flags whether the week's sheet exists", async () => {
    const sheets = await parseWorkbook(sample);
    const run = (d: string) => planWithRegister(sheets, d, (p) => resolveInfo({}, p.id, p.name), 1, "suggestion", {});
    expect(run("2026-12-22")).toMatchObject({ date: "2026-12-22", weekday: 2, sheet: { name: "652", found: true } });
    expect(run("2027-01-04").sheet).toMatchObject({ name: "701", found: true }); // week 1 of 2027
    const missing = run("2026-12-28"); // ISO week 53 of 2026: sample has no sheet "653"
    expect(missing.sheet).toEqual({ name: "653", found: false });
    expect(missing.problems).toEqual([{ kind: "sheet_missing", sheet: "653" }]);
    expect(missing.registerCheck).toBeUndefined();
  });
});

describe("trial upload: unknown product and empty required cell still produce the plan", () => {
  const file = () => new File([readFileSync("data/sample-orders.xlsx")], "sample-orders.xlsx");
  it("returns the plan with both warnings, not an error", async () => {
    const register = { "100101": { name: "Hummus Original", line: 1, group: "Medium/Large" /* allergen empty */ }, "999999": { name: "Not on sheet", line: 3, allergen: "x" } };
    const run = await planFromUpload(file(), null, null, new Date("2026-12-21T09:00:00Z"), "2026-12-22", JSON.stringify(register));
    expect(run.status).toBe("ok");
    const res = run.result!;
    expect(res.totalCartons).toBeGreaterThan(0);
    const check = res.registerCheck!;
    expect(check.unknown.map((u) => u.id)).toContain("100102"); // on the sheet, not in the register
    expect(check.incomplete.find((i) => i.id === "100101")?.missing).toContain("allergen"); // empty required cell
    expect(check.unknown.map((u) => u.id)).not.toContain("999999"); // register-only rows are not "unknown"
  });
  it("an invalid register is a 422-style error and plans nothing", async () => {
    await expect(planFromUpload(file(), null, null, new Date(), "2026-12-22", JSON.stringify({ "1": { name: "Bad 1", reserve: -1 } }))).rejects.toBeInstanceOf(RegisterInvalidError);
    await expect(planFromUpload(file(), null, null, new Date(), "2026-12-22", JSON.stringify({ "abc": { name: "x" } }))).rejects.toBeInstanceOf(RegisterInvalidError);
    await expect(planFromUpload(file(), null, null, new Date(), "2026-12-22", JSON.stringify([1]))).rejects.toBeInstanceOf(RegisterInvalidError);
  });
  it("malformed register JSON falls back to an empty register (plan still made)", async () => {
    const run = await planFromUpload(file(), null, null, new Date("2026-12-21T09:00:00Z"), "2026-12-22", "{not json");
    expect(run.status).toBe("ok");
  });
  it("group override from the trial request is applied", async () => {
    const register = { "100101": { name: "A", line: 1, group: "Medium/Large", allergen: "x" }, "100102": { name: "B", line: 1, group: "Small", allergen: "x" } };
    const free = await planFromUpload(file(), null, null, new Date("2026-12-21T09:00:00Z"), "2026-12-22", JSON.stringify(register));
    const chosen = free.result!.groups!.find((g) => g.line === 1)!.chosen;
    const other = chosen === "Small" ? "Medium/Large" : "Small";
    const forced = await planFromUpload(file(), null, null, new Date("2026-12-21T09:00:00Z"), "2026-12-22", JSON.stringify(register), null, { 1: other });
    expect(forced.result!.groups!.find((g) => g.line === 1)).toMatchObject({ chosen: other, overridden: true });
  });
});

describe("register lookups use own keys only", () => {
  it.fails("BUG#R5 (remove .fails when fixed): a sheet article number like 'constructor' is reported as unknown, not matched to Object.prototype", () => {
    expect(compareRegister([{ id: "constructor", name: "X" }], {}).unknown.map((u) => u.id)).toEqual(["constructor"]);
  });
});
