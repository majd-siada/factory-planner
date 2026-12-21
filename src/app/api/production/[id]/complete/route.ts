import { isTrialMode } from "@/lib/mode";
import { completeProduction } from "@/lib/inventory-service";

export const dynamic = "force-dynamic";

/** {id} = article number (the `id` of a plan item). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const r = await completeProduction(id, body);
  return Response.json(r.body, { status: r.status });
}
