import { describe, expect, it } from "vitest";
import { compareRegister } from "@/lib/register-check";
import type { Register } from "@/lib/products";

describe("compareRegister", () => {
  const sheet = [{ id: "1", name: "Hummus Original 275gx6" }, { id: "2", name: "Hummus 150gx6" }, { id: "3", name: "Falafel 2kgx2" }, { id: "4", name: "Sås 1kgx6" }, { id: "5", name: "Hummus 10kg" }, { id: "6", name: "Nytt" }];
  const register: Register = {
    "1": { line: 1, allergen: "Sesam", group: "Medium/Large" }, // complete
    "2": { line: 1, allergen: "Sesam" }, // group missing (line 1)
    "3": { allergen: "Fisk" }, // line missing (and its group, but the line is unknown: falls back to the name -> line 2)
    "4": { line: 3 }, // allergen missing; no group needed on line 3
    "5": { line: 1, allergen: "Sesam", flexible: true }, // flexible: group not required
  };

  it("flags products on the sheet that are not in the register, with a link to the row", () => {
    expect(compareRegister(sheet, register).unknown).toEqual([{ id: "6", name: "Nytt", registerRowLink: "/register#row-6" }]);
  });

  it("flags missing line, allergen and (lines 1 and 2) group, never for flexible products", () => {
    expect(compareRegister(sheet, register).incomplete).toEqual([
      { id: "2", name: "Hummus 150gx6", missing: ["group"], registerRowLink: "/register#row-2" },
      { id: "3", name: "Falafel 2kgx2", missing: ["line", "group"], registerRowLink: "/register#row-3" },
      { id: "4", name: "Sås 1kgx6", missing: ["allergen"], registerRowLink: "/register#row-4" },
    ]);
  });

  it("is empty for an empty sheet or a complete register", () => {
    expect(compareRegister([], register)).toEqual({ unknown: [], incomplete: [] });
    expect(compareRegister([sheet[0]], register)).toEqual({ unknown: [], incomplete: [] });
  });
});
