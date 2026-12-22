// Sample data used while /api/inventory and /api/projection are not available.
import type { InventoryItem, InventoryResponse, ProjectionResponse } from "./inventory-types";

const p = (value: number, assumed = false) => ({ value, assumed });
const mk = (o: Partial<InventoryItem> & Pick<InventoryItem, "id" | "name" | "onHand" | "reserved" | "incoming" | "target" | "recommended" | "status" | "explanation">): InventoryItem => ({
  line: 1, reserve: 0, position: o.onHand - o.reserved + o.incoming, available: o.onHand - o.reserved, inProgress: 0, plannedProduction: o.recommended,
  forecast: { total: 520, confirmed: 400, estimated: 120, days: [] }, params: { safety: p(90, true), reserve: p(0, true), maxLevel: p(1100, true), batchSize: p(144) },
  netRequirement: o.recommended, batches: Math.round(o.recommended / 144), shortageDate: null, productionDate: null, nextCycleDate: null, excessDate: null, ...o,
});

const items = [
  mk({ id: "H275", name: "Hummus 275g x6", onHand: 300, reserved: 120, incoming: 0, inProgress: 144, target: 610, recommended: 576, status: "reorder", explanation: "stock 180 + 0 incoming; orders next 2 days 520; safety 90; required 430 -> rounded to 576 (4 pallets)" }),
  mk({ id: "C200", name: "Coop hummus 200g", onHand: 1500, reserved: 100, incoming: 0, target: 400, recommended: 0, status: "excess", explanation: "stock 1400 exceeds max 900; no production needed" }),
  mk({ id: "F500", name: "Falafel 500g", line: 2, onHand: 60, reserved: 40, incoming: 100, target: 260, recommended: 162, status: "reorder", explanation: "stock 120 incl. 100 incoming; orders next 2 days 200; safety 40; required 120 -> rounded to 162 (1 pallet)" }),
];

export const stubInventory: InventoryResponse = { date: "2026-12-21", items, problems: [] };

const dates = Array.from({ length: 8 }, (_, i) => new Date(Date.UTC(2026, 11, 21 + i)).toISOString().slice(0, 10));
export const stubProjection: ProjectionResponse = {
  date: "2026-12-21",
  days: dates.length,
  dates,
  items: items.map((it) => ({
    id: it.id, name: it.name, shortageDate: null, excessDate: null,
    stock: dates.map((_, i) => it.position - i * 70),
    withPlan: dates.map((_, i) => it.position - i * 70 + (i >= 2 ? it.recommended : 0)),
    target: dates.map(() => it.target),
  })),
};
