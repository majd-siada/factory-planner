// One "plan run": read the order file, apply the rules, store the result.
// Used by both the button and the daily schedule.
import { addDays, factoryNow, nextWorkingDay } from "./dates";
import { getAllParams, getGroupOverrides, getRegister, getSettings, insertPlanRun, listMovements, type PlanRun } from "./db";
import { own, resolveInfo } from "./products";
import { getOrderSource } from "./order-source";
import { cartonCountsOf } from "./inventory-model";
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
    // The same inputs as the inventory view: recorded movements (production completions replace the planner's Plan),
    // product parameters (reserve, batch size ...) and the register's cartons per pallet.
    const inventory = { movements: listMovements({ from: addDays(planDate, -120), to: addDays(planDate, 30) }), params: getAllParams(), cartonCounts: cartonCountsOf(register) };
    const result = planWithRegister(workbook.sheets, planDate, infoFor, settings.lookaheadDays, settings.quantityBasis, register, getGroupOverrides(planDate), inventory);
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
