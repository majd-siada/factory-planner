// The planner's manual group pick in normal (non-trial) mode. Call from a server action:
//   await setGroupOverride(1, "Medium/Large");   // pick a group for line 1 for the current plan date
//   await setGroupOverride(1, null);             // back to automatic
// The pick is stored for the plan's date (the next working day, as runPlan computes it) and the plan is re-run straight away.
import { factoryNow, nextWorkingDay } from "./dates";
import { saveGroupOverride } from "./db";
import { runPlan } from "./run-plan";

/** The date the next plan run is for (what the home page shows). */
export function currentPlanDate(now: Date = new Date()): string {
  return nextWorkingDay(factoryNow(now).date);
}

export async function setGroupOverride(line: 1 | 2, group: string | null, now: Date = new Date()): Promise<void> {
  if (line !== 1 && line !== 2) throw new Error("invalid line");
  const planDate = currentPlanDate(now); // exactly what runPlan uses, so the pick can never be stored for another day
  saveGroupOverride(line, planDate, group);
  await runPlan("manual", now);
}
