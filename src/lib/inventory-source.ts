// Loads dashboard data from the API (Back end). Falls back to a stub while the API is missing.
import { headers } from "next/headers";
import type { Lang } from "./i18n";
import type { InventoryResponse, ProjectionResponse } from "./inventory-types";
import { stubInventory, stubProjection } from "./inventory-stub";

async function origin(): Promise<string> {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host") ?? "127.0.0.1:3000"}`;
}

async function getJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${await origin()}${path}`, { cache: "no-store" });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export async function loadDashboard(lang: Lang): Promise<{ inventory: InventoryResponse; projection: ProjectionResponse; stub: boolean }> {
  const [inv, proj] = await Promise.all([getJson<InventoryResponse>(`/api/inventory?lang=${lang}`), getJson<ProjectionResponse>("/api/projection")]);
  if (inv && proj) return { inventory: inv, projection: proj, stub: false };
  return { inventory: stubInventory, projection: stubProjection, stub: true };
}
