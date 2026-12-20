import { describe, expect, it } from "vitest";
import { isDue, type SchedulerState } from "@/lib/scheduler";

const settings = { runTime: "15:00", autoRun: true };
const fresh: SchedulerState = { doneDate: null, attemptsDate: null, attempts: 0, lastAttemptAt: 0 };
// Winter: Stockholm = UTC+1. 2026-12-21 is a Monday.
const at = (iso: string) => new Date(iso);

describe("isDue", () => {
  it("runs on a working day at or after the run time", () => {
    expect(isDue(at("2026-12-21T13:59:00Z"), settings, fresh)).toBe(false); // 14:59
    expect(isDue(at("2026-12-21T14:00:00Z"), settings, fresh)).toBe(true); // 15:00
    expect(isDue(at("2026-12-21T16:30:00Z"), settings, fresh)).toBe(true); // catches up after a restart
  });

  it("runs on Thursday (for Monday) but not Friday to Sunday", () => {
    expect(isDue(at("2026-12-24T14:00:00Z"), settings, fresh)).toBe(true);
    expect(isDue(at("2026-12-25T14:00:00Z"), settings, fresh)).toBe(false);
    expect(isDue(at("2026-12-27T14:00:00Z"), settings, fresh)).toBe(false);
  });

  it("does not run when turned off or already done today", () => {
    expect(isDue(at("2026-12-21T14:00:00Z"), { ...settings, autoRun: false }, fresh)).toBe(false);
    expect(isDue(at("2026-12-21T14:00:00Z"), settings, { ...fresh, doneDate: "2026-12-21" })).toBe(false);
    expect(isDue(at("2026-12-22T14:00:00Z"), settings, { ...fresh, doneDate: "2026-12-21" })).toBe(true);
  });

  it("retries a failed run after 5 minutes, at most 3 times a day", () => {
    const failedOnce = { ...fresh, attemptsDate: "2026-12-21", attempts: 1, lastAttemptAt: at("2026-12-21T14:00:00Z").getTime() };
    expect(isDue(at("2026-12-21T14:03:00Z"), settings, failedOnce)).toBe(false);
    expect(isDue(at("2026-12-21T14:05:00Z"), settings, failedOnce)).toBe(true);
    expect(isDue(at("2026-12-21T15:00:00Z"), settings, { ...failedOnce, attempts: 3 })).toBe(false);
  });
});
