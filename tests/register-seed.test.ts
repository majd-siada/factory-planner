import { describe, expect, it } from "vitest";
import { seedRow, trialRegisterMap } from "../src/app/register/trial-register";

describe("trial register seeding", () => {
  it("moves the pack size out of the name", () => {
    expect(seedRow("100101", "Hummus Original 275gx6")).toEqual({ id: "100101", name: "Hummus Original", spec: "275gx6" });
    expect(seedRow("100105", "Hummus Original 2,5kg")).toEqual({ id: "100105", name: "Hummus Original", spec: "2,5kg" });
  });
  it("keeps the sheet name when digits would remain", () => {
    expect(seedRow("1", "Mix 2 Hummus 275gx6").name).toBe("Mix 2 Hummus 275gx6");
  });
  it("leaves digit names out of the map sent with the plan request", () => {
    expect(trialRegisterMap([{ id: "1", name: "Mix 2 Hummus", spec: "x" }])["1"]).not.toHaveProperty("name");
    expect(trialRegisterMap([{ id: "2", name: "Hummus" }])["2"]).toHaveProperty("name", "Hummus");
  });
});
