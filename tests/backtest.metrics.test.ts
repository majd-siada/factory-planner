import { describe, expect, it } from "vitest";
import { buildSeries, inferBatch, mondayOfSheet, replay, type Series } from "./backtest/metrics";
import { referenceEngine } from "./backtest/engine-adapter";

describe("backtest helpers", () => {
  it("maps sheet names to Mondays", () => {
    expect(mondayOfSheet("250")).toBe("2022-12-12");
    expect(mondayOfSheet("301")).toBe("2023-01-02");
    expect(mondayOfSheet("2250")).toBe("2022-12-12");
    expect(mondayOfSheet("Mall")).toBeNull();
  });
  it("infers pallet multiples", () => {
    expect(inferBatch([288, 432, 576, 720])).toBe(144);
    expect(inferBatch([162, 324])).toBe(162);
    expect(inferBatch([])).toBe(1);
  });
  it("scores a perfect copy of the planner at 100% match, same shortage", () => {
    const days = (plans: number[], orders: number[]) => plans.map((plan, i) => ({ date: `2023-01-0${i + 2}`, plan, orders: orders[i] }));
    const s: Series = { id: "1", name: "x", weekStart: { "2023-01-02": 0 }, days: days([100, 0, 0], [50, 50, 10]) };
    let i = 0;
    const m = replay([s], () => s.days[i++ % 3].plan);
    expect(m.exactMatch).toBe(1);
    expect(m.engineShortageRate).toBe(m.plannerShortageRate);
  });
  it("counts a shortage the engine avoids", () => {
    const s: Series = { id: "1", name: "x", weekStart: { "2023-01-02": 0 }, days: [
      { date: "2023-01-02", plan: 0, orders: 100 }, { date: "2023-01-03", plan: 0, orders: 0 } ] };
    const m = replay([s], referenceEngine(1));
    expect(m.plannerShortageRate).toBe(1);
    expect(m.engineShortageRate).toBe(0);
  });
});
