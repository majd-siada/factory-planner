import { isTrialMode } from "@/lib/mode";
import { updateParams } from "@/lib/inventory-service";

export const dynamic = "force-dynamic";

export async function PUT(request: Request) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const r = updateParams(body);
  return Response.json(r.body, { status: r.status });
}
