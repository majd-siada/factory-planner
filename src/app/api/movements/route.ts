import { isTrialMode } from "@/lib/mode";
import { createMovement, isJsonRequest, readJsonBody, movementsResponse } from "@/lib/inventory-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  const r = movementsResponse(new URL(request.url));
  return Response.json(r.body, { status: r.status });
}

export async function POST(request: Request) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  if (!isJsonRequest(request)) return Response.json({ error: "json_required" }, { status: 415 });
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  const r = await createMovement(body);
  return Response.json(r.body, { status: r.status });
}
