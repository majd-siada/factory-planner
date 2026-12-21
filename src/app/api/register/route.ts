import { isTrialMode } from "@/lib/mode";
import { isJsonRequest } from "@/lib/inventory-service";
import { registerAdd, registerGet, registerPut } from "@/lib/register-service";
import { runPlan } from "@/lib/run-plan";

export const dynamic = "force-dynamic";

export async function GET() {
  if (isTrialMode()) return new Response("Not found", { status: 404 }); // the trial keeps its register in the browser
  const r = registerGet();
  return Response.json(r.body, { status: r.status });
}

export async function PUT(request: Request) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  if (!isJsonRequest(request)) return Response.json({ error: "json_required" }, { status: 415 });
  const body = await request.json().catch(() => null);
  const r = registerPut(body);
  if (r.status === 200) await runPlan("manual"); // so the plan on the home page uses the new register straight away
  return Response.json(r.body, { status: r.status });
}

/** Add a product row: { id, name }. */
export async function POST(request: Request) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  if (!isJsonRequest(request)) return Response.json({ error: "json_required" }, { status: 415 });
  const body = await request.json().catch(() => null);
  const r = registerAdd(body);
  if (r.status === 201) await runPlan("manual");
  return Response.json(r.body, { status: r.status });
}
