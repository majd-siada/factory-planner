import { isTrialMode } from "@/lib/mode";
import { readJsonBody, isJsonRequest } from "@/lib/http";
import { inventoryResponse } from "@/lib/inventory-service";
import { sanitizeSettings } from "@/lib/settings-validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  try {
    const q = new URL(request.url).searchParams;
    const r = await inventoryResponse(q.get("date"), q.get("lang"));
    return Response.json(r.body, { status: r.status });
  } catch (err) {
    console.error("[inventory] failed", err);
    return Response.json({ error: "unreadable" }, { status: 500 });
  }
}

/** Same as GET, but the browser's settings come along: { date?, lang?, settings? } so manual forecast adjustments apply (settings live in the browser). */
export async function POST(request: Request) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  if (!isJsonRequest(request)) return Response.json({ error: "json_required" }, { status: 415 });
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = (parsed.body && typeof parsed.body === "object" ? parsed.body : {}) as { date?: unknown; lang?: unknown; settings?: unknown };
  const cleaned = sanitizeSettings(body.settings);
  if (cleaned.errors.length > 0) return Response.json({ errors: cleaned.errors }, { status: 422 });
  try {
    const r = await inventoryResponse(typeof body.date === "string" ? body.date : null, typeof body.lang === "string" ? body.lang : null, cleaned.settings.adjustments);
    return Response.json(r.body, { status: r.status });
  } catch (err) {
    console.error("[inventory] failed", err);
    return Response.json({ error: "unreadable" }, { status: 500 });
  }
}
