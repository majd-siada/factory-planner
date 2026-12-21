import { isTrialMode } from "@/lib/mode";
import { createMovement, movementsResponse } from "@/lib/inventory-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  const r = movementsResponse(new URL(request.url));
  return Response.json(r.body, { status: r.status });
}

export async function POST(request: Request) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const r = await createMovement(body);
  return Response.json(r.body, { status: r.status });
}
