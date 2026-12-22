import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "override-test-"));
process.env.DB_FILE = path.join(dir, "t.db");
process.env.ORDERS_FILE = path.join(process.cwd(), "data", "sample-orders.xlsx");
process.env.DISABLE_SCHEDULER = "1";
const db = await import("@/lib/db");
const { setGroupOverride } = await import("@/lib/group-override");
const { runPlan } = await import("@/lib/run-plan");
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const NOW = new Date("2026-12-21T09:00:00Z"); // plan date 2026-12-22 (sheet 652)

describe("group override (normal mode)", () => {
  it("is stored per plan date and used by the plan run; null goes back to automatic", async () => {
    db.saveRegister({ "100101": { line: 1, group: "Medium/Large" }, "100102": { line: 1, group: "Small" } });
    await runPlan("manual", NOW);
    const auto = db.latestPlanRun()!.result!.groups!.find((g) => g.line === 1)!;
    expect(auto.overridden).toBe(false);
    const other = ["Medium/Large", "Small"].find((g) => g !== auto.chosen);
    expect(other).toBeDefined();

    await setGroupOverride(1, other!, NOW);
    expect(db.getGroupOverrides("2026-12-22")).toEqual({ 1: other });
    const picked = db.latestPlanRun()!.result!.groups!.find((g) => g.line === 1)!;
    expect(picked).toMatchObject({ chosen: other, overridden: true });

    expect(db.getGroupOverrides("2026-12-23")).toEqual({}); // another day: automatic
    await setGroupOverride(1, null, NOW);
    expect(db.getGroupOverrides("2026-12-22")).toEqual({});
    expect(db.latestPlanRun()!.result!.groups!.find((g) => g.line === 1)!.overridden).toBe(false);
  });
  it("rejects a line without groups", async () => {
    await expect(setGroupOverride(3 as never, "X", NOW)).rejects.toThrow();
  });
});

describe("override date", () => {
  it("is stored for the date runPlan computes from the clock, even right after midnight and with no earlier run", async () => {
    const lateNight = new Date("2026-12-21T23:30:00Z"); // 00:30 on 2026-12-22 in Stockholm: plan date is 2026-12-23
    await setGroupOverride(1, "Small", lateNight);
    expect(db.getGroupOverrides("2026-12-23")).toEqual({ 1: "Small" });
    expect(db.getGroupOverrides("2026-12-22")).toEqual({});
    await setGroupOverride(1, null, lateNight);
  });
});
