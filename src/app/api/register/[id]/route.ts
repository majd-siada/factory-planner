import { isTrialMode } from "@/lib/mode";
import { isJsonRequest, readJsonBody } from "@/lib/inventory-service";
import { registerDelete, registerPatch } from "@/lib/register-service";
import { runPlan } from "@/lib/run-plan";

export const dynamic = "force-dynamic";

/** {id} = article number. Body { field, value }. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  if (!isJsonRequest(request)) return Response.json({ error: "json_required" }, { status: 415 });
  const { id } = await params;
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  const r = registerPatch(id, body);
  if (r.changed) await runPlan("manual");
  return Response.json(r.body, { status: r.status });
}

/** Remove a saved row. A product that is still on the order sheet comes back as a seeded row. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  const { id } = await params;
  const r = registerDelete(id);
  if (r.changed) await runPlan("manual");
  return Response.json(r.body, { status: r.status });
}
