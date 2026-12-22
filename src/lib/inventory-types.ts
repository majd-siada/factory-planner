// API contract for the dashboard, agreed with Back end. All figures are computed
// by the server; the UI only displays them. Quantities are cartons, dates YYYY-MM-DD.
// Fields marked "requested" were asked of Back end and are optional until they ship.

export type StockStatus = "ok" | "reorder" | "shortage" | "excess";
export interface Param { value: number | null; assumed: boolean; source?: "setting" | "register" | "default" }
export type ParamKey = "safety" | "reserve" | "minLevel" | "maxLevel" | "batchSize" | "leadTimeDays" | "capacity" | "coverageDays";

export interface InventoryItem {
  id: string;
  name: string;
  line: number | null;
  onHand: number;
  reserved: number;
  reserve: number; // strategic reserve, always deducted from available
  incoming: number;
  position: number; // available + incoming
  available: number; // onHand - reserve - reserved (server-computed)
  inProgress?: number; // requested
  plannedProduction?: number; // requested
  forecast: { total: number; confirmed: number; estimated: number; days: { date: string; orders: number; source: "confirmed" | "history" }[] };
  params: Partial<Record<ParamKey, Param>>;
  target: number;
  netRequirement: number;
  recommended: number;
  batches: number;
  status: StockStatus;
  shortageDate: string | null;
  productionDate: string | null;
  nextCycleDate: string | null;
  excessDate: string | null;
  explanation: string;
}

export interface InventoryTotals {
  onHand: number; reserved: number; available: number; incoming: number; safety: number; reserve: number;
  forecast: number; plannedProduction: number; inProgress: number; recommended: number;
}

export interface InventoryResponse { date: string; items: InventoryItem[]; totals?: InventoryTotals; problems: string[] }

export interface ProjectionItem { id: string; name: string; stock: number[]; withPlan: number[]; target: number[]; shortageDate: string | null; excessDate: string | null }
export interface ProjectionResponse { date: string; days: number; dates: string[]; items: ProjectionItem[]; problems?: string[] }

export type MovementKind = "count" | "production" | "shipment" | "receipt" | "adjustment";
export interface MovementRequest { productId: string; date: string; kind: MovementKind; quantity: number; note?: string }
