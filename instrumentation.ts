// Next.js calls register() once when the server starts.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.DISABLE_SCHEDULER !== "1") {
    const { startScheduler } = await import("./src/lib/scheduler");
    startScheduler();
  }
}
