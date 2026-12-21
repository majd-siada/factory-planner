import { isTrialMode } from "@/lib/mode";
import { isJsonRequest, readJsonBody, updateParams } from "@/lib/inventory-service";

export const dynamic = "force-dynamic";

export async function PUT(request: Request) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  if (!isJsonRequest(request)) return Response.json({ error: "json_required" }, { status: 415 });
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  const r = await updateParams(body);
  return Response.json(r.body, { status: r.status });
}
