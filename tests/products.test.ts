import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { defaultsFromName, formatQuantity, kgFromSpec, resolveInfo, sanitizeRegister, specFromName, unitGrams } from "@/lib/products";
import { planPdf } from "@/lib/pdf";
import type { PlanRun } from "@/lib/db";

describe("product register helpers", () => {
  it.each([
    ["Sevan Hummus Original 275gx6", "275gx6", 1.65],
    ["Falafel fryst 2kgX2", "2kgx2", 4],
    ["Falafel 18x90g", "18x90g", 1.62],
    ["Gucamole  150 gX6", "150gx6", 0.9],
    ["Hummus Original 2,5kg", "2,5kg", undefined], // one pack: spec only, kg per carton unknown
    ["Hummus utan vikt", undefined, undefined],
  ])("reads the pack size from %s", (name, spec, kg) => {
    expect(specFromName(name)).toBe(spec);
    expect(spec ? kgFromSpec(spec) : undefined).toBe(kg);
  });

  it("fills defaults from the name: line, EKO marking, falafel counted in kg", () => {
    expect(defaultsFromName("Falafel 2kgx2")).toMatchObject({ line: 2, unit: "kg", kgPerCarton: 4, marking: "Konventionell" });
    expect(defaultsFromName("Hummus EKO 200gx6")).toMatchObject({ line: 1, unit: "dfp", marking: "EKO" });
  });

  it("lets saved values win over the defaults, and ignores empty ones", () => {
    const info = resolveInfo({ "1": { line: 3, allergen: "Sesam", spec: "" } }, "1", "Hummus 275gx6");
    expect(info).toMatchObject({ line: 3, allergen: "Sesam", spec: "275gx6" });
  });

  it("formats the quantity in cartons or kg", () => {
    expect(formatQuantity(486, { unit: "dfp" })).toBe("486 dfp");
    expect(formatQuantity(250, { unit: "kg", kgPerCarton: 4 })).toBe("1000 kg (250 dfp)");
    expect(formatQuantity(10, { unit: "kg" })).toBe("10 dfp"); // no kg per carton known
  });

  it("cleans untrusted register data", () => {
    const clean = sanitizeRegister({
      "194101": { line: 2, allergen: "  Sesam  ", unit: "kg", kgPerCarton: "4", extra: "x" },
      "bad id!": { line: 1 },
      "2": { line: 9, unit: "ton", kgPerCarton: -1, brand: "x".repeat(100) },
      "3": "not an object",
    });
    expect(clean).toEqual({ "194101": { line: 2, allergen: "Sesam", unit: "kg", kgPerCarton: 4 }, "2": { brand: "x".repeat(60) } });
    expect(sanitizeRegister([1, 2])).toEqual({});
    expect(sanitizeRegister(null)).toEqual({});
  });
});

describe("PlayPlan PDF", () => {
  const item = (id: string, quantity: number) => ({
    id, product: `Hummus ${id} 275gx6`, cartons: quantity, stock: 0, orders: quantity, ordersAhead: 0, plannerPlan: 0, quantity,
    info: { line: 1 as const, spec: "275gx6", allergen: "Sesam", brand: "Sevan", marking: "Konventionell", unit: "dfp" as const },
  });
  const run = (n: number): PlanRun => ({
    id: 1, createdAt: "2026-12-20T14:00:00Z", planDate: "2026-12-21", trigger: "manual", status: "ok", error: null, sourceLabel: "orders.xlsx", sourceVersion: null,
    result: {
      lines: [{ line: 1, items: Array.from({ length: n }, (_, i) => item(String(1000 + i), i === 0 ? 0 : 10)) }, { line: 2, items: [] }, { line: 3, items: [] }, { line: 4, items: [] }],
      totalCartons: 10 * (n - 1), products: [], lookaheadDays: 1, problems: [{ kind: "unknown_product", product: "X (1)" }],
    },
  });

  it("is A4 landscape and continues onto more pages when long", async () => {
    const short = await PDFDocument.load(await planPdf(run(5), "sv"));
    expect(short.getPageCount()).toBe(1);
    const { width, height } = short.getPage(0).getSize();
    expect([Math.round(width), Math.round(height)]).toEqual([842, 595]);
    expect((await PDFDocument.load(await planPdf(run(60), "en"))).getPageCount()).toBeGreaterThan(1);
  });
});

describe("assumed falafel group defaults", () => {
  it.each([
    ["Sevan Falafel Fryst Gråärta 2kgx2", "Large"],
    ["Falafel Original 2kgx2", "Large"],
    ["Falafel Original 200gx6", "Small"],
    ["Falafel Fryst 2kgx4", "Small"],
    ["Falafel Fryst 1kgx2", "Small"],
    ["Falafel Original", "Small"],
  ])("%s -> %s", (name, group) => expect(defaultsFromName(name).group).toBe(group));
  it("only falafel gets a default on line 2", () => {
    expect(defaultsFromName("Sevan Burgare Vego Fryst 18x90g").group).toBeUndefined();
    expect(defaultsFromName("Sevan Vitlök Pressad Färsk 1kgx2")).toMatchObject({ line: 2 });
    expect(defaultsFromName("Sevan Vitlök Pressad Färsk 1kgx2").group).toBeUndefined();
    expect(defaultsFromName("Toum vitlökssås 200gx6").line).toBe(1);
  });
});

describe("assumed hummus group defaults", () => {
  it.each([
    ["Sevan Hummus Original 150gx6", { group: "Small" }],
    ["Sevan Hummus Original 200gx6", { group: "Small" }],
    ["Sevan Hummus Original 275gx6", { group: "Medium/Large" }],
    ["Sevan Hummus Original 400gx6", { group: "Medium/Large" }],
    ["Sevan Hummus Original 10kg", { group: "Medium/Large" }], // 10 kg follows its group; no default flexible
    ["Sevan Hummus Original 2,5kg", { group: "Medium/Large" }],
    ["Sevan Hummus Original 250gx6", {}], // between the two: planner decides
    ["Toum vitlökssås 200gx6", {}], // not hummus: stays line 1 without a group
    ["Sevan Falafel Fryst 2kgx2", { group: "Large" }], // falafel rule, see below
  ])("%s -> %j", (name, expected) => {
    const { group, flexible } = defaultsFromName(name);
    expect({ ...(group ? { group } : {}), ...(flexible ? { flexible } : {}) }).toEqual(expected);
  });
  it("unitGrams", () => {
    expect([unitGrams("150gx6"), unitGrams("2kgx2"), unitGrams("18x90g"), unitGrams("10kg"), unitGrams("x")]).toEqual([150, 2000, 90, 10000, undefined]);
  });
});

describe("sanitizeRegister keeps the new register cells and drops bad ones", () => {
  it("keeps name, cartonCount, group, flexible, reserve; drops invalid number cells and a __proto__ key", () => {
    const out = sanitizeRegister(JSON.parse('{"1":{"name":"Hummus","cartonCount":144,"group":"Small","flexible":true,"reserve":5,"line":1},"2":{"name":"Bad 1","cartonCount":-1,"reserve":"x"},"__proto__":{"line":1}}'));
    expect(out["1"]).toEqual({ name: "Hummus", cartonCount: 144, group: "Small", flexible: true, reserve: 5, line: 1 });
    expect(out["2"]).toEqual({ name: "Bad 1" }); // names are not digit-checked here (that rule is for hand-typed edits)
    expect(Object.keys(out)).toEqual(["1", "2"]);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
  });
});
