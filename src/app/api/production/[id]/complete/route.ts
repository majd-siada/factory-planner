import { isTrialMode } from "@/lib/mode";
import { completeProduction, isJsonRequest, readJsonBody } from "@/lib/inventory-service";

export const dynamic = "force-dynamic";

/** {id} = article number (the `id` of a plan item). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  if (!isJsonRequest(request)) return Response.json({ error: "json_required" }, { status: 415 });
  const { id } = await params;
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body ?? {};
  const r = await completeProduction(id, body);
  return Response.json(r.body, { status: r.status });
}
