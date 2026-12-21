// One "plan run": read the order file, apply the rules, store the result.
// Used by both the button and the daily schedule.
import { addDays, factoryNow, nextWorkingDay } from "./dates";
import { getGroupOverrides, getRegister, getSettings, insertPlanRun, listMovements, type PlanRun } from "./db";
import { own, resolveInfo } from "./products";
import { getOrderSource } from "./order-source";
import { planWithRegister } from "./plan-extras";

export async function runPlan(trigger: PlanRun["trigger"], now: Date = new Date()): Promise<PlanRun["status"]> {
  const planDate = nextWorkingDay(factoryNow(now).date);
  const base = { createdAt: now.toISOString(), planDate, trigger };
  try {
    const workbook = await getOrderSource().read();
    const register = getRegister();
    const settings = getSettings();
    // The line must be confirmed by the planner (no guessing here); other fields fall back to the name.
    const infoFor = (p: { id: string; name: string }) => ({ ...resolveInfo(register, p.id, p.name), line: own(register, p.id)?.line });
    // Production that was really completed replaces the planner's "Plan" for earlier days.
    const made = new Map<string, number>();
    for (const m of listMovements({ from: addDays(planDate, -7), to: planDate })) {
      if (m.kind === "production") made.set(`${m.productId}|${m.date}`, (made.get(`${m.productId}|${m.date}`) ?? 0) + m.quantity);
    }
    const result = planWithRegister(workbook.sheets, planDate, infoFor, settings.lookaheadDays, settings.quantityBasis, register, getGroupOverrides(planDate), (id, date) => made.get(`${id}|${date}`));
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
