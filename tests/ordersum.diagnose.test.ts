import { describe, expect, it } from "vitest";
import type { Cell } from "@/lib/planning";
import { diagnoseOrdersum } from "./helpers/ordersum-diagnostic";

// Layout of the real sheets: Ordersum. | Saldo | Plan <day> | customers ... ; one made-up product per case.
const H: Cell[] = ["Artikelnr", "Artikel", "Ordersum.", "Saldo", "Plan MÅN", "A", "B", "Ordersum.", "Saldo", "Plan TIS", "A", "B", "Kg"];
const sheet = (rows: Cell[][]) => ({ name: "652", rows: [H, ...rows] });
describe("ordersum diagnostic (made-up cases)", () => {
  it("classifies equal, missing (equals a trailing cell), excess and blank Ordersum cells", () => {
    const c = diagnoseOrdersum([
      sheet([
        [1, "X", 30, 0, 0, 10, 20, 0, 0, 0, 0, 0, 0], // equal Monday, Tuesday 0 = 0
        [2, "Y", 35, 0, 0, 10, 20, 0, 0, 0, 0, 0, 5], // Monday short by 5 = the trailing cell (Kg 5)
        [3, "Z", 10, 0, 0, 10, 20, 0, 0, 0, 0, 0, 0], // Monday excess 20
        [4, "W", null, 0, 0, 10, 20, 0, 0, 0, 0, 0, 0], // blank Ordersum
      ]),
    ]);
    expect(c["A equal"]).toBeGreaterThanOrEqual(2);
    expect(c["C parsed < Ordersum"]).toBe(1);
    expect(c["C2 equals a cell RIGHT of the last block (trailing columns)"]).toBe(1);
    expect(c["D parsed > Ordersum"]).toBe(1);
    expect(c["Ordersum cell blank"]).toBeGreaterThanOrEqual(1);
  });
});
