// Request parsing for /api/kpi (pure): from, to, optional line, lang.
import { isValidDate, addDays } from "./dates";
import type { KpiQuery, LineId } from "./settings-types";
import { LINE_IDS } from "./settings-types";

/** Longest KPI period: the real workbook spans about 630 days (2025 week 17 to 2027 week 1); two years plus margin, still bounded. */
export const MAX_KPI_DAYS = 800;

export function parseKpiQuery(get: (key: string) => string | null): { ok: true; query: KpiQuery; lang: "en" | "sv" } | { ok: false; error: string } {
  const from = get("from")?.trim() ?? "";
  const to = get("to")?.trim() ?? "";
  if (!isValidDate(from) || !isValidDate(to)) return { ok: false, error: "invalid_date" };
  if (to < from || to > addDays(from, MAX_KPI_DAYS)) return { ok: false, error: "invalid_range" };
  const lineParam = get("line")?.trim() ?? "";
  let line: LineId | undefined;
  if (lineParam !== "") {
    const n = Number(lineParam);
    if (!LINE_IDS.includes(n as LineId)) return { ok: false, error: "invalid_line" };
    line = n as LineId;
  }
  const lang = get("lang") === "sv" ? "sv" : "en";
  return { ok: true, query: { fromDate: from, toDate: to, ...(line ? { line } : {}) }, lang };
}
