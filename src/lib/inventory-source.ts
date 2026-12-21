// Loads dashboard data straight from the inventory service (the same functions the
// API routes call), so there is no HTTP self-fetch: no auth/Host-header problems.
// The sample data is only used when DASHBOARD_STUB=1, never as a silent fallback.
import type { Lang } from "./i18n";
import { inventoryResponse, projectionResponse } from "./inventory-service";
import { stubInventory, stubProjection } from "./inventory-stub";
import type { InventoryResponse, ProjectionResponse } from "./inventory-types";

export type DashboardData =
  | { ok: true; inventory: InventoryResponse; projection: ProjectionResponse; stub: boolean }
  | { ok: false; error: string };

export async function loadDashboard(lang: Lang): Promise<DashboardData> {
  if (process.env.DASHBOARD_STUB === "1") return { ok: true, inventory: stubInventory, projection: stubProjection, stub: true };
  try {
    const [inv, proj] = await Promise.all([inventoryResponse(null, lang), projectionResponse(null, null)]);
    if (inv.status !== 200 || proj.status !== 200) return { ok: false, error: JSON.stringify((inv.status !== 200 ? inv : proj).body) };
    return { ok: true, inventory: inv.body as InventoryResponse, projection: proj.body as ProjectionResponse, stub: false };
  } catch (err) {
    console.error("[dashboard] failed", err);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
