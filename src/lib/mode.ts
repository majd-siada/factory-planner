/**
 * Trial mode = the Vercel test deployment. Testers upload the order Excel in
 * the browser and nothing is stored on the server (no database, no daily run).
 * On by default on Vercel, or force it with TRIAL_MODE=1.
 */
export function isTrialMode(): boolean {
  return process.env.TRIAL_MODE === "1" || (process.env.VERCEL === "1" && process.env.TRIAL_MODE !== "0");
}
