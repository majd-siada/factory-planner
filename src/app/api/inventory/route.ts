import { isTrialMode } from "@/lib/mode";
import { inventoryResponse } from "@/lib/inventory-service";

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
