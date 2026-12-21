import { describe, expect, it } from "vitest";
import { seedRowFromSheet } from "@/lib/register-seed";

describe("seedRowFromSheet: the full sheet name is the name; the spec is a default", () => {
  it.each([
    ["Sevan Hummus Original 275gx6", { name: "Sevan Hummus Original 275gx6", spec: "275gx6" }],
    ["Falafel Fryst 2kgx2", { name: "Falafel Fryst 2kgx2", spec: "2kgx2" }],
    ["Sevan Burgare Vego Fryst 18x90g", { name: "Sevan Burgare Vego Fryst 18x90g", spec: "18x90g" }],
    ["Hummus 2,5kg", { name: "Hummus 2,5kg", spec: "2,5kg" }],
    ["Okänd Produkt", { name: "Okänd Produkt" }],
  ])("%s", (sheet, expected) => expect(seedRowFromSheet("1", sheet)).toEqual({ id: "1", ...expected }));
  it("trims the name", () => expect(seedRowFromSheet("1", "  Toum  ")).toEqual({ id: "1", name: "Toum" }));
});
