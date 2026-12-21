import { describe, expect, it } from "vitest";
import { seedRowFromSheet, stripSpec } from "@/lib/register-seed";

describe("seedRowFromSheet", () => {
  it.each([
    ["Sevan Hummus Original 275gx6", { name: "Sevan Hummus Original", spec: "275gx6" }],
    ["Hummus Original 275gx6", { name: "Hummus Original", spec: "275gx6" }],
    ["Falafel Fryst 2kgx2", { name: "Falafel Fryst", spec: "2kgx2" }],
    ["Sevan Burgare Vego Fryst 18x90g", { name: "Sevan Burgare Vego Fryst", spec: "18x90g" }],
    ["Gucamole  150 gX6", { name: "Gucamole", spec: "150gx6" }],
    ["Ompackning Oliver 1kg", { name: "Ompackning Oliver", spec: "1kg" }],
    ["Hummus 2,5kg", { name: "Hummus", spec: "2,5kg" }],
  ])("%s", (sheet, expected) => expect(seedRowFromSheet("1", sheet)).toEqual({ id: "1", ...expected }));

  it("keeps the sheet name (and sheetName) when digits remain, never throws away the name", () => {
    expect(seedRowFromSheet("2", "Hummus 2 i 1 Special")).toEqual({ id: "2", name: "Hummus 2 i 1 Special", sheetName: "Hummus 2 i 1 Special" });
    expect(seedRowFromSheet("3", "275gx6")).toEqual({ id: "3", name: "275gx6", spec: "275gx6", sheetName: "275gx6" }); // nothing left after stripping
    expect(seedRowFromSheet("4", "Okänd Produkt")).toEqual({ id: "4", name: "Okänd Produkt" });
  });
  it("stripSpec leaves a name without a spec alone", () => expect(stripSpec("  Toum  ")).toBe("Toum"));
});
