// One "plan run": read the order file, apply the rules, store the result.
// Used by both the button and the daily schedule.
import { factoryNow, nextWorkingDay } from "./dates";
import { getProductLines, getSettings, insertPlanRun, type PlanRun } from "./db";
import { getOrderSource } from "./order-source";
import { planForDate } from "./planning";

export async function runPlan(trigger: PlanRun["trigger"], now: Date = new Date()): Promise<PlanRun["status"]> {
  const planDate = nextWorkingDay(factoryNow(now).date);
  const base = { createdAt: now.toISOString(), planDate, trigger };
  try {
    const workbook = await getOrderSource().read();
    const lines = getProductLines();
    const result = planForDate(workbook.sheets, planDate, (p) => lines[p.id], getSettings().lookaheadDays);
    insertPlanRun({ ...base, status: "ok", error: null, sourceLabel: workbook.label, sourceVersion: workbook.version, result });
    console.info(`[plan] ${trigger} run for ${planDate}: ${result.totalCartons} cartons, ${result.problems.length} problem(s)`);
    return "ok";
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    insertPlanRun({ ...base, status: "error", error: message, sourceLabel: null, sourceVersion: null, result: null });
    console.error(`[plan] ${trigger} run for ${planDate} failed:`, err);
    return "error";
  }
}
