// One "plan run": read the order file, apply the rules, store the result.
// Used by both the button and the daily schedule.
import { addDays, factoryNow, nextWorkingDay } from "./dates";
import { getAllParams, getGroupOverrides, getRegister, getSettings, insertPlanRun, listMovements, type PlanRun } from "./db";
import { own, resolveInfo } from "./products";
import { getOrderSource } from "./order-source";
import { learnedInputs } from "./learn";
import { buildSettingsFrom } from "./stock-build";
import { cartonCountsOf } from "./inventory-model";
import { planWithRegister } from "./plan-extras";
import type { ColumnMap } from "./column-map";
import type { QuantityBasis } from "./planning";
import type { GroupOverrides } from "./register-types";
import { DEFAULT_SETTINGS, type AppSettings } from "./settings-types";

/** Builds a plan from the configured order source and the database (register, parameters, movements) WITHOUT storing it.
 *  `settings` are the browser's AppSettings (capacity, shifts, adjustments ...): the server keeps none of its own. */
export async function computeServerPlan(opts: { now?: Date; planDate?: string; settings?: AppSettings; groupOverrides?: GroupOverrides; lookaheadDays?: number; quantityBasis?: QuantityBasis; columnMap?: ColumnMap } = {}): Promise<PlanRun> {
  const now = opts.now ?? new Date();
  const planDate = opts.planDate ?? nextWorkingDay(factoryNow(now).date);
  const workbook = await getOrderSource().read();
  const register = getRegister();
  const stored = getSettings();
  // The line must be confirmed by the planner (no guessing here); other fields fall back to the name.
  const infoFor = (p: { id: string; name: string }) => ({ ...resolveInfo(register, p.id, p.name), line: own(register, p.id)?.line });
  // The same inputs as the inventory view: recorded movements (production completions replace the planner's Plan),
  // product parameters (reserve, batch size ...) and the register's cartons per pallet.
  const inventory = { movements: listMovements({ from: addDays(planDate, -120), to: addDays(planDate, 30) }), params: getAllParams(), cartonCounts: cartonCountsOf(register), learnedParams: learnedInputs(opts.settings?.learned, register).learnedParams, buildSettings: buildSettingsFrom(register, opts.settings?.learned), columnMap: opts.columnMap };
  const result = planWithRegister(workbook.sheets, planDate, infoFor, opts.lookaheadDays ?? stored.lookaheadDays, opts.quantityBasis ?? stored.quantityBasis, register, opts.groupOverrides ?? getGroupOverrides(planDate), inventory, opts.settings ?? DEFAULT_SETTINGS);
  return { id: 0, createdAt: now.toISOString(), planDate, trigger: "manual", status: "ok", error: null, sourceLabel: workbook.label, sourceVersion: workbook.version, result };
}

export async function runPlan(trigger: PlanRun["trigger"], now: Date = new Date()): Promise<PlanRun["status"]> {
  const planDate = nextWorkingDay(factoryNow(now).date);
  const base = { createdAt: now.toISOString(), planDate, trigger };
  try {
    const run = await computeServerPlan({ now, planDate });
    insertPlanRun({ ...base, status: "ok", error: null, sourceLabel: run.sourceLabel, sourceVersion: run.sourceVersion, result: run.result });
    console.info(`[plan] ${trigger} run for ${planDate}: ${run.result!.totalCartons} cartons, ${run.result!.problems.length} problem(s)`);
    return "ok";
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    insertPlanRun({ ...base, status: "error", error: message, sourceLabel: null, sourceVersion: null, result: null });
    console.error(`[plan] ${trigger} run for ${planDate} failed:`, err);
    return "error";
  }
}
