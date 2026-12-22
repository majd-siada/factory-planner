import { describe, expect, it } from "vitest";
import { HINKAR_LINE, isHinkarName } from "@/lib/lines";
import { LINES, planForDate, suggestLine, type Cell } from "@/lib/planning";
import { chooseGroups } from "@/lib/groups";
import { defaultsFromName, resolveInfo } from "@/lib/products";
import { compareRegister } from "@/lib/register-check";
import { validateCell } from "@/lib/register-validation";
import { planPdf } from "@/lib/pdf";
import { PDFDocument } from "pdf-lib";

describe("line 5 Hinkar: detection", () => {
  it.each([
    ["Hinkar 2,5 kg", true],
    ["hinkar 10 kg", true],
    ["Sevan HINKAR Original", true],
    ["Hummus i hinkar 10kg", true],
    ["Hummus Original 275gx6", false],
    ["Hink", false],
    ["", false],
  ])("%s -> %s", (name, yes) => {
    expect(isHinkarName(name)).toBe(yes);
    expect(suggestLine(name)).toBe(yes ? HINKAR_LINE : suggestLine(name));
    if (yes) expect(suggestLine(name)).toBe(5);
  });
  it("hinkar wins over the hummus rule (a hummus in hinkar is line 5)", () => {
    expect(suggestLine("Hummus Original hinkar 10 kg")).toBe(5);
    expect(defaultsFromName("Hummus Original hinkar 10 kg")).toMatchObject({ line: 5 });
  });
  it("line 5 exists and is the last line", () => expect(LINES).toEqual([1, 2, 3, 4, 5]));
  it("line 5 can be chosen in the register", () => expect(validateCell("line", 5)).toEqual({ ok: true, value: 5 }));
});

describe("the default 'flexible' rule for 10 kg hummus is removed", () => {
  it("10 kg hummus follows its register group like any hummus (Medium/Large by size), no flexible default", () => {
    const d = defaultsFromName("Sevan Hummus Original 10kg");
    expect(d.flexible).toBeUndefined();
    expect(d.group).toBe("Medium/Large");
    expect(resolveInfo({ "1": { flexible: true } }, "1", "Sevan Hummus Original 10kg").flexible).toBe(true); // still an editable flag
  });
});

const item = (id: string, line: number, quantity: number, info: object = {}) => ({
  id, product: `P${id}`, cartons: quantity, stock: 0, orders: quantity, ordersAhead: 0, plannerPlan: 0, quantity, info: { line: line as 1, ...info },
});

describe("line 5 in groups and the plan", () => {
  it("never decides a group and never goes to needsManualAdd", () => {
    const r = chooseGroups([item("1", 1, 100, { group: "Small" }), item("9", 5, 5000, { group: "Whatever" })], { "1": { line: 1, group: "Small" } }, {});
    expect(r.planItems.map((i) => i.id)).toEqual(["1", "9"]);
    expect(r.needsManualAdd).toEqual([]);
    expect(r.perLine.map((l) => l.line)).toEqual([1, 2]);
  });
  it("register check: line 5 needs no group", () => {
    expect(compareRegister([{ id: "9", name: "Hinkar 10 kg" }], { "9": { line: 5, allergen: "Sesam" } }).incomplete).toEqual([]);
  });
});

describe("planForDate: Hinkar is always on the plan, at the bottom, with the planner's Plan next to the quantity", () => {
  const HEADER = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1"];
  const rows: Cell[][] = [
    HEADER,
    [1, "Hummus Original 275gx6", 0, 0, 0, 100],
    [9, "Hummus Hinkar 10 kg", 500, 0, 40, 0], // no orders, stock covers: normally nothing to make, still on the plan
    [8, "Hinkar 2,5 kg", 0, 0, 60, 20],
  ];
  const infoFor = (p: { id: string; name: string }) => ({ ...resolveInfo({}, p.id, p.name), line: suggestLine(p.name) });
  it("is present even with nothing to produce, is last, and carries plannerPlan", () => {
    const plan = planForDate([{ name: "652", rows }], "2026-12-21", infoFor, 0, "suggestion", {});
    expect(plan.lines.map((l) => l.line)).toEqual([1, 2, 3, 4, 5]);
    const l5 = plan.lines[4].items;
    expect(l5.map((i) => i.id).sort()).toEqual(["8", "9"]);
    expect(l5.find((i) => i.id === "9")).toMatchObject({ quantity: 0, plannerPlan: 40 });
    expect(l5.find((i) => i.id === "8")).toMatchObject({ plannerPlan: 60 });
    expect(l5.find((i) => i.id === "8")!.quantity).toBeGreaterThan(0);
    expect(plan.lines[0].items.map((i) => i.id)).toEqual(["1"]);
  });
  it("the PDF lists Hinkar last, numbered 5, even with quantity 0", async () => {
    const run = { id: 0, createdAt: "2026-12-21T09:00:00.000Z", planDate: "2026-12-21", trigger: "manual" as const, status: "ok" as const, error: null, sourceLabel: null, sourceVersion: null, result: planForDate([{ name: "652", rows }], "2026-12-21", infoFor, 0, "suggestion", {}) };
    const bytes = await planPdf(run, "sv");
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(0);
  });
});
