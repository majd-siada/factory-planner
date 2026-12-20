// Daily automatic run. A simple timer inside the server process checks every
// 30 seconds whether it is time. Fine for one always-on server; if the app is
// later hosted on a platform that sleeps, replace this with a cron trigger
// that calls runPlan("scheduled").
import { factoryNow, isWorkingDay } from "./dates";
import { getSettings, type Settings } from "./db";
import { runPlan } from "./run-plan";

export const MAX_ATTEMPTS_PER_DAY = 3;
const RETRY_AFTER_MS = 5 * 60 * 1000;

export interface SchedulerState {
  doneDate: string | null; // factory date of the last successful scheduled run
  attemptsDate: string | null;
  attempts: number;
  lastAttemptAt: number;
}

/** Pure decision: should the scheduled run start now? */
export function isDue(now: Date, settings: Settings, state: SchedulerState): boolean {
  if (!settings.autoRun) return false;
  const { date, time } = factoryNow(now);
  if (!isWorkingDay(date)) return false; // runs on working days (all 7 days by default)
  if (time < settings.runTime) return false; // "HH:MM" strings compare correctly
  if (state.doneDate === date) return false;
  const attempts = state.attemptsDate === date ? state.attempts : 0;
  if (attempts >= MAX_ATTEMPTS_PER_DAY) return false;
  if (attempts > 0 && now.getTime() - state.lastAttemptAt < RETRY_AFTER_MS) return false;
  return true;
}

const g = globalThis as unknown as { plannerScheduler?: NodeJS.Timeout };

export function startScheduler(): void {
  if (g.plannerScheduler) return; // already running (dev mode reloads modules)
  const state: SchedulerState = { doneDate: null, attemptsDate: null, attempts: 0, lastAttemptAt: 0 };
  let busy = false;

  const tick = async () => {
    if (busy) return;
    const now = new Date();
    if (!isDue(now, getSettings(), state)) return;
    busy = true;
    const date = factoryNow(now).date;
    state.attempts = state.attemptsDate === date ? state.attempts + 1 : 1;
    state.attemptsDate = date;
    state.lastAttemptAt = now.getTime();
    try {
      if ((await runPlan("scheduled", now)) === "ok") state.doneDate = date;
    } finally {
      busy = false;
    }
  };

  g.plannerScheduler = setInterval(() => void tick(), 30_000);
  console.info("[scheduler] started");
}
