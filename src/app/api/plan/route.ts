// Normal mode: a stateless plan with the BROWSER's settings (settings live in the browser, the server stores none).
// POST { date?, lang?, settings?, lookahead?, basis?, groupOverride1?, groupOverride2?, format? }  ->  the same JSON as POST /api/trial/plan,
// from the configured order source and the stored register; ?format=pdf (or format: "pdf") -> the PlayPlan PDF. Nothing is saved.
import { isValidDate } from "@/lib/dates";
import { isJsonRequest, readJsonBody } from "@/lib/http";
import { isLang } from "@/lib/i18n";
import { isTrialMode } from "@/lib/mode";
import { planPdf } from "@/lib/pdf";
import { pdfResponse } from "@/lib/pdf-response";
import { planResponseBody } from "@/lib/plan-response";
import { computeServerPlan } from "@/lib/run-plan";
import { sanitizeColumnMap } from "@/lib/column-map";
import { sanitizeSettings } from "@/lib/settings-validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (isTrialMode()) return new Response("Not found", { status: 404 }); // the trial uses POST /api/trial/plan with an upload
  if (!isJsonRequest(request)) return Response.json({ error: "json_required" }, { status: 415 });
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const b = (parsed.body && typeof parsed.body === "object" && !Array.isArray(parsed.body) ? parsed.body : {}) as Record<string, unknown>;

  const date = typeof b.date === "string" && b.date.trim() !== "" ? b.date.trim() : undefined;
  if (date !== undefined && !isValidDate(date)) return Response.json({ error: "invalid_date" }, { status: 400 });
  const lang = isLang(b.lang) ? b.lang : "sv";
  const lookahead = b.lookahead === undefined ? undefined : Number(b.lookahead);
  if (lookahead !== undefined && ![0, 1, 2, 3].includes(lookahead)) return Response.json({ error: "invalid_lookahead" }, { status: 400 });
  if (b.basis !== undefined && b.basis !== "suggestion" && b.basis !== "orders") return Response.json({ error: "invalid_basis" }, { status: 400 });
  const cleaned = sanitizeSettings(b.settings);
  if (cleaned.errors.length > 0) return Response.json({ errors: cleaned.errors }, { status: 422 });
  const columns = sanitizeColumnMap(b.columnMap);
  if (columns.errors.length > 0) return Response.json({ errors: columns.errors }, { status: 422 });
  const pick = (v: unknown) => (typeof v === "string" && v.trim() !== "" && v.length <= 60 ? v.trim() : undefined);
  const overrides = { ...(pick(b.groupOverride1) ? { 1: pick(b.groupOverride1) } : {}), ...(pick(b.groupOverride2) ? { 2: pick(b.groupOverride2) } : {}) };

  try {
    const run = await computeServerPlan({ planDate: date, settings: cleaned.settings, columnMap: columns.map, lookaheadDays: lookahead, quantityBasis: b.basis as "suggestion" | "orders" | undefined, ...(Object.keys(overrides).length > 0 ? { groupOverrides: overrides } : {}) });
    if (b.format === "pdf" || new URL(request.url).searchParams.get("format") === "pdf") return pdfResponse(await planPdf(run, lang), run.planDate);
    return Response.json(planResponseBody(run, lang));
  } catch (err) {
    console.error("[plan] failed", err);
    return Response.json({ error: "unreadable" }, { status: 500 });
  }
}
