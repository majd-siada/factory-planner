// QA browser-parse: the 45-sheet real-file shape (Plan/Ordersum blocks, then "Order", "Order total", price/sum columns) must not warn.
import { describe, expect, it } from "vitest";
import { parseWeekSheet, type Cell } from "@/lib/planning";

const DAYS = ["MÅN", "TIS", "ONS", "TOR", "FRE"];
function sheet(trailing: string[]) {
  const header: Cell[] = ["Artikelnr", "Artikel", "Inv. Jeeves"];
  DAYS.forEach((d) => header.push("Ordersum.", "Saldo", "Inv.", `Plan ${d}`, "Kund 1", "Kund 2"));
  header.push(...trailing);
  const row: Cell[] = [910001, "Hummus Alfa 275gx6", 100];
  DAYS.forEach(() => row.push(30, 0, 0, null, 10, 20));
  row.push(...trailing.map(() => 150));
  return [[], [], [], header, row] as Cell[][];
}
const kinds = (t: string[]) => parseWeekSheet("652", sheet(t)).problems.map((p) => p.kind);

describe("no false columns_dropped for the trailing block", () => {
  it("'Order' then price / sum columns: no warning", () => expect(kinds(["Order", "Pris", "Summa"])).toEqual([]));
  it.fails("'Order', 'Order total', price, sum: no warning (the total column is not a customer)", () => expect(kinds(["Order", "Order total", "Pris", "Summa"])).toEqual([]));
  it.fails("'Order total' alone and in English / Swedish spellings", () => {
    for (const h of ["Order total", "Order totalt", "Total order", "Totalt"]) expect(kinds(["Order", h, "Pris"]), h).toEqual([]);
  });
  it("a real customer column after 'Order' still warns", () => expect(kinds(["Order", "Kund 3"])).toContain("columns_dropped"));
});
