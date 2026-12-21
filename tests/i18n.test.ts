import { describe, expect, it } from "vitest";
import { t } from "../src/lib/i18n";

describe("i18n", () => {
  it("sv and en have the same keys", () => {
    expect(Object.keys(t("en")).sort()).toEqual(Object.keys(t("sv")).sort());
  });
  it("dashboard status and parameter names match across languages", () => {
    expect(Object.keys(t("en").dStatusNames).sort()).toEqual(Object.keys(t("sv").dStatusNames).sort());
    expect(Object.keys(t("en").dParamNames).sort()).toEqual(Object.keys(t("sv").dParamNames).sort());
  });
});
