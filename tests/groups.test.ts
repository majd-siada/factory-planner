import { describe, expect, it } from "vitest";
import { chooseGroups, groupNamesByLine } from "@/lib/groups";
import type { PlanItem } from "@/lib/planning";
import type { Register } from "@/lib/products";

const item = (id: string, line: 1 | 2 | 3 | 4, quantity: number, info: Partial<PlanItem["info"]> = {}): PlanItem => ({
  id, product: `P${id}`, cartons: quantity, stock: 0, orders: quantity, ordersAhead: 0, plannerPlan: 0, quantity, info: { line, ...info },
});

const register: Register = {
  "1": { line: 1, group: "Small" },
  "2": { line: 1, group: "Small" },
  "3": { line: 1, group: "Medium/Large" },
  "4": { line: 1, group: "Medium/Large" },
  "5": { line: 1, flexible: true }, // 10 kg hummus
  "6": { line: 2, group: "Large" },
  "7": { line: 2, group: "Small" },
  "8": { line: 3 },
  "9": { line: 4 },
};

describe("groupNamesByLine", () => {
  it("lists group names per line in first-named order", () => {
    expect(groupNamesByLine(register)).toEqual([{ line: 1, names: ["Small", "Medium/Large"] }, { line: 2, names: ["Large", "Small"] }]);
  });
});

describe("chooseGroups", () => {
  it("picks the group with the largest summed requirement; other groups need a manual add", () => {
    const items = [item("1", 1, 100), item("2", 1, 150), item("3", 1, 200), item("6", 2, 10)];
    const r = chooseGroups(items, register, {});
    const l1 = r.perLine.find((l) => l.line === 1)!;
    expect(l1).toEqual({ line: 1, chosen: "Small", candidates: [{ group: "Small", requirement: 250 }, { group: "Medium/Large", requirement: 200 }], overridden: false });
    expect(r.planItems.map((i) => i.id)).toEqual(["1", "2", "6"]);
    expect(r.needsManualAdd.map((i) => i.id)).toEqual(["3"]);
    expect(r.perLine.find((l) => l.line === 2)).toMatchObject({ chosen: "Large", overridden: false });
  });

  it("ties keep the first named group", () => {
    const r = chooseGroups([item("3", 1, 100), item("1", 1, 100)], register, {});
    expect(r.perLine[0].chosen).toBe("Small"); // Small is named first in the register
    expect(r.perLine[0].candidates.map((c) => c.group)).toEqual(["Small", "Medium/Large"]);
  });

  it("flexible products are always in the plan and never decide the group", () => {
    const r = chooseGroups([item("5", 1, 9999), item("3", 1, 10)], register, {});
    expect(r.perLine[0]).toMatchObject({ chosen: "Medium/Large", candidates: [{ group: "Medium/Large", requirement: 10 }] });
    expect(r.planItems.map((i) => i.id)).toEqual(["5", "3"]);
    expect(r.needsManualAdd).toEqual([]);
    // flexible alone: no group has a requirement
    const alone = chooseGroups([item("5", 1, 50)], register, {});
    expect(alone.perLine[0]).toMatchObject({ chosen: null, candidates: [] });
    expect(alone.planItems.map((i) => i.id)).toEqual(["5"]);
  });

  it("a planner override wins, and is marked overridden; an unknown override is ignored", () => {
    const items = [item("1", 1, 300), item("3", 1, 10)];
    const o = chooseGroups(items, register, { 1: "Medium/Large" });
    expect(o.perLine[0]).toMatchObject({ chosen: "Medium/Large", overridden: true });
    expect(o.planItems.map((i) => i.id)).toEqual(["3"]);
    expect(o.needsManualAdd.map((i) => i.id)).toEqual(["1"]);
    expect(chooseGroups(items, register, { 1: "Huge" }).perLine[0]).toMatchObject({ chosen: "Small", overridden: false });
    // an override for a group with no requirement is allowed
    expect(chooseGroups([item("1", 1, 5)], register, { 1: "Medium/Large" }).perLine[0]).toMatchObject({ chosen: "Medium/Large", overridden: true });
  });

  it("lines 3 and 4 are untouched; products without a group stay on the plan", () => {
    const items = [item("8", 3, 40), item("9", 4, 20), item("99", 1, 30, {}), item("1", 1, 5)];
    const r = chooseGroups(items, register, {});
    expect(r.planItems.map((i) => i.id)).toEqual(["8", "9", "99", "1"]);
    expect(r.needsManualAdd).toEqual([]);
  });

  it("reads group and flexible from the item's info when the register has no entry", () => {
    const r = chooseGroups([item("50", 2, 10, { group: "Small" }), item("51", 2, 20, { group: "Large" })], {}, {});
    expect(r.perLine[1]).toMatchObject({ line: 2, chosen: "Large" });
  });

  it("no items: nothing chosen", () => {
    const r = chooseGroups([], register, {});
    expect(r.perLine.map((l) => [l.line, l.chosen])).toEqual([[1, null], [2, null]]);
    expect(r.planItems).toEqual([]);
  });
});
