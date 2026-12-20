import { describe, expect, it } from "vitest";
import path from "node:path";
import { LocalFileSource } from "@/lib/order-source";
import { planForWeekday } from "@/lib/planning";

// End-to-end check of the real reading path: .xlsx file -> sheets -> plan.
describe("sample order file", () => {
  const source = new LocalFileSource(path.join(import.meta.dirname, "..", "data", "sample-orders.xlsx"));
  const lines = {
    "Hummus Classic 500 g": 1, "Hummus Chili 250 g": 1,
    "Falafel 1 kg": 2, "Falafel Mini 400 g": 2,
    "Tahinisås 300 ml": 3, "Vitlökssås 300 ml": 3,
    "Ompackning Oliver 1 kg": 4, "Ompackning Pitabröd 6-pack": 4,
  } as const;

  it("has one sheet per day of the week", async () => {
    const wb = await source.read();
    expect(wb.sheets.map((s) => s.name)).toEqual(["Måndag", "Tisdag", "Onsdag", "Torsdag", "Fredag", "Lördag", "Söndag"]);
  });

  it("plans Saturday (half of Tuesday's orders)", async () => {
    const plan = planForWeekday((await source.read()).sheets, 6, lines);
    expect(plan.problems).toEqual([]);
    expect(plan.lines[0].items[0]).toEqual({ product: "Hummus Classic 500 g", cartons: 75 }); // (80+40+10+20)/2
  });

  it("plans Monday: sums customers and subtracts produced", async () => {
    const plan = planForWeekday((await source.read()).sheets, 1, lines);
    expect(plan.problems).toEqual([]);
    // Hummus Classic: 100+50+30+20 = 200 ordered, 200 produced -> not planned
    expect(plan.lines[0].items).toEqual([{ product: "Hummus Chili 250 g", cartons: 70 }]);
    // Falafel 1 kg: 60+80+40+10 = 190, minus 150 produced = 40
    expect(plan.lines[1].items[0]).toEqual({ product: "Falafel 1 kg", cartons: 40 });
  });

  it("plans Thursday and flags the new product", async () => {
    const plan = planForWeekday((await source.read()).sheets, 4, lines);
    expect(plan.problems).toEqual([{ kind: "unknown_product", product: "Hummus Pesto 250 g" }]);
    expect(plan.lines[0].items[0]).toEqual({ product: "Hummus Classic 500 g", cartons: 240 });
  });
});
