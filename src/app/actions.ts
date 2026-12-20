"use server";
// Server actions: the only ways the UI changes data.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { saveProductLines, saveSettings } from "@/lib/db";
import { isLang } from "@/lib/i18n";
import { LINES, type Line } from "@/lib/planning";
import { runPlan } from "@/lib/run-plan";
import { isTrialMode } from "@/lib/mode";

// The trial stores nothing, so these actions are switched off there.
function blockInTrial() {
  if (isTrialMode()) redirect("/");
}

export async function createPlanNow() {
  blockInTrial();
  await runPlan("manual");
  revalidatePath("/");
  redirect("/");
}

export async function saveLines(formData: FormData) {
  blockInTrial();
  const lines: Record<string, Line | null> = {};
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("line:")) continue;
    const n = Number(value);
    lines[key.slice(5)] = LINES.includes(n as Line) ? (n as Line) : null;
  }
  saveProductLines(lines);
  // Re-plan so the plan on the home page uses the new lines straight away.
  await runPlan("manual");
  revalidatePath("/", "layout");
  redirect("/products?saved=1");
}

export async function saveSettingsAction(formData: FormData) {
  blockInTrial();
  const runTime = String(formData.get("runTime") ?? "");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(runTime)) redirect("/settings?error=time");
  const lookahead = Number(formData.get("lookaheadDays"));
  saveSettings({ runTime, autoRun: formData.get("autoRun") === "on", lookaheadDays: [0, 1, 2, 3].includes(lookahead) ? lookahead : 1 });
  revalidatePath("/settings");
  redirect("/settings?saved=1");
}

export async function setLanguage(formData: FormData) {
  const lang = formData.get("lang");
  if (isLang(lang)) (await cookies()).set("lang", lang, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  revalidatePath("/", "layout");
}
