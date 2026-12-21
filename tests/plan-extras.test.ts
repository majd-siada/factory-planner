import { describe, expect, it } from "vitest";
import { planWithRegister } from "@/lib/plan-extras";
import { resolveInfo, type Register } from "@/lib/products";
import type { Cell } from "@/lib/planning";

const HEADER = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan TIS", "K1"];
const row = (id: number, name: string, orders: number): Cell[] => [id, name, 0, 0, 0, orders];
const sheets = [{ name: "652", rows: [HEADER, row(1, "Hummus Original 150gx6", 100), row(2, "Hummus Original 275gx6", 60), row(3, "Hummus Original 10kg", 40), row(4, "Falafel Original 2kgx2", 30), row(5, "Sås Tahini 1kgx6", 20), row(6, "Okänd Produkt", 10)] }];
// Tuesday 2026-12-22 is in sheet "652"; the sheet has only the Tuesday block.
const register: Register = {
  "1": { line: 1, allergen: "Sesam", group: "Small" },
  "2": { line: 1, allergen: "Sesam", group: "Medium/Large" },
  "3": { line: 1, allergen: "Sesam", flexible: true },
  "4": { line: 2, allergen: "Fisk", group: "Large" },
  "5": { line: 3, allergen: "Sesam" },
};
const infoFor = (p: { id: string; name: string }) => ({ ...resolveInfo(register, p.id, p.name), line: register[p.id]?.line });

describe("planWithRegister", () => {
  const run = (overrides = {}, date = "2026-12-22") => planWithRegister(sheets, date, infoFor, 0, "suggestion", register, overrides);

  it("keeps the winning group, flexible and other lines; others need a manual add", () => {
    const r = run();
    expect(r.lines.flatMap((l) => l.items.map((i) => i.id))).toEqual(["1", "3", "4", "5"]);
    expect(r.needsManualAdd?.map((i) => i.id)).toEqual(["2"]);
    expect(r.groups?.[0]).toMatchObject({ line: 1, chosen: "Small", overridden: false });
    expect(r.totalCartons).toBe(100 + 40 + 30 + 20);
  });
  it("honours a planner override", () => {
    const r = run({ 1: "Medium/Large" });
    expect(r.lines.flatMap((l) => l.items.map((i) => i.id))).toEqual(["2", "3", "4", "5"]);
    expect(r.needsManualAdd?.map((i) => i.id)).toEqual(["1"]);
    expect(r.groups?.[0]).toMatchObject({ chosen: "Medium/Large", overridden: true });
  });
  it("adds the register check, date, weekday and sheet", () => {
    const r = run();
    expect(r.date).toBe("2026-12-22");
    expect(r.weekday).toBe(2);
    expect(r.sheet).toEqual({ name: "652", found: true });
    expect(r.registerCheck?.unknown.map((u) => u.id)).toEqual(["6"]);
    expect(r.registerCheck?.incomplete).toEqual([]);
    expect(r.registerCheck?.unknown[0].registerRowLink).toBe("/register#row-6");
    // the unknown product has no line, so it is reported (as before) and never blocks the plan
    expect(r.problems.some((p) => p.kind === "unknown_product")).toBe(true);
  });
  it("reports a missing sheet with found:false and still returns the day facts", () => {
    const r = run({}, "2027-03-02");
    expect(r.sheet?.found).toBe(false);
    expect(r.date).toBe("2027-03-02");
    expect(r.problems[0]).toMatchObject({ kind: "sheet_missing" });
    expect(r.groups).toBeUndefined();
  });
});
