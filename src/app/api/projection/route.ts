import { isTrialMode } from "@/lib/mode";
import { projectionResponse } from "@/lib/inventory-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (isTrialMode()) return new Response("Not found", { status: 404 });
  const q = new URL(request.url).searchParams;
  try {
    const r = await projectionResponse(q.get("date"), q.get("days"));
    return Response.json(r.body, { status: r.status });
  } catch (err) {
    console.error("[projection] failed", err);
    return Response.json({ error: "unreadable" }, { status: 500 });
  }
}
