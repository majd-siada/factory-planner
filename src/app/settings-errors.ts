// Turns the server's {path, code} settings errors into one readable sentence (sv/en via the labels).
import type { TrialLabels } from "@/lib/i18n";
import type { SettingsError } from "@/lib/settings-types";

export function describeSettingsPath(path: string, tr: TrialLabels): string {
  const parts = path.split(".");
  const field = (k: string) => ({ palletsPerShift: tr.capPallets, shifts: tr.capShifts, shiftOverrides: tr.capOverrides, value: tr.adjValue, from: tr.adjFrom, to: tr.adjTo, reason: tr.adjReason, mode: tr.adjMode, scope: tr.adjScope } as Record<string, string>)[k] ?? k;
  if (parts[0] === "capacity" && parts[1] === "lines") return `${tr.capTitle}: ${tr.line} ${parts[2]}, ${field(parts[3] ?? "")}`;
  if (parts[0] === "adjustments") return `${tr.adjTitle} ${Number(parts[1]) + 1}, ${field(parts[2] ?? "")}`;
  return path;
}

export function describeSettingsErrors(errors: Pick<SettingsError, "path" | "code">[], tr: TrialLabels): string {
  const list = errors.slice(0, 5).map((e) => `${describeSettingsPath(e.path, tr)}: ${tr.setErrorCodes[e.code] ?? tr.setErrorCodes.invalid}`).join("; ");
  return `${tr.setErrorsTitle} ${list}`;
}
