// Next.js calls register() once when the server starts.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.DISABLE_SCHEDULER === "1") return;
  const { isTrialMode } = await import("./src/lib/mode");
  if (isTrialMode()) return; // no daily run in the trial: nothing is stored
  const { startScheduler } = await import("./src/lib/scheduler");
  startScheduler();
}
