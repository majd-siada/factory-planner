// SQLite storage: one small file (data/planner.db). Enough for one factory and
// a few users; can move to PostgreSQL later if the app becomes multi-factory.
import Database from "better-sqlite3";
import path from "node:path";
import { DEFAULT_LOOKAHEAD_DAYS, type PlanResult, type QuantityBasis } from "./planning";
import { sanitizeRegister, type Register } from "./products";
import { EMPTY_PARAMS, PARAM_KEYS, type Movement, type MovementKind, type ParamKey, type ProductParams } from "./inventory";

const globalForDb = globalThis as unknown as { plannerDb?: Database.Database };

function open(): Database.Database {
  const db = new Database(process.env.DB_FILE ?? path.join(process.cwd(), "data", "planner.db"));
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY /* article number */, info TEXT NOT NULL /* JSON ProductInfo */);
    CREATE TABLE IF NOT EXISTS plan_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      plan_date TEXT NOT NULL,
      trigger TEXT NOT NULL CHECK (trigger IN ('manual', 'scheduled')),
      status TEXT NOT NULL CHECK (status IN ('ok', 'error')),
      error TEXT,
      source_label TEXT,
      source_version TEXT,
      result_json TEXT
    );
    CREATE TABLE IF NOT EXISTS inventory_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id TEXT NOT NULL,
      date TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('count', 'production', 'shipment', 'receipt', 'adjustment')),
      quantity REAL NOT NULL,
      note TEXT,
      source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'production_complete')),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS inventory_movements_product_date ON inventory_movements (product_id, date);
    -- NULL = not set: the app uses a data-derived default and flags it "assumed, confirm".
    CREATE TABLE IF NOT EXISTS product_params (
      product_id TEXT PRIMARY KEY,
      safety REAL, min_level REAL, max_level REAL, batch_size REAL,
      lead_time_days REAL, capacity REAL, coverage_days REAL, reserve REAL
    );
  `);
  // Databases made before the strategic reserve existed: CREATE TABLE IF NOT EXISTS does not add the column.
  const paramColumns = db.prepare("PRAGMA table_info(product_params)").all() as { name: string }[];
  if (!paramColumns.some((c) => c.name === "reserve")) db.exec("ALTER TABLE product_params ADD COLUMN reserve REAL");
  // One-time move from the old table that held only the line per product.
  const old = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='product_lines'").get();
  if (old) {
    db.exec(`INSERT OR IGNORE INTO products (id, info) SELECT product, json_object('line', line) FROM product_lines WHERE line IS NOT NULL;
             DROP TABLE product_lines;`);
  }
  return db;
}

export function db(): Database.Database {
  // Reuse one connection (Next.js dev mode reloads modules often).
  return (globalForDb.plannerDb ??= open());
}

// ---- settings ----
export interface Settings {
  runTime: string; // "HH:MM", factory time
  autoRun: boolean;
  lookaheadDays: number; // also cover orders this many days ahead (0-3)
  quantityBasis: QuantityBasis;
}
const DEFAULTS: Settings = { runTime: "15:00", autoRun: true, lookaheadDays: DEFAULT_LOOKAHEAD_DAYS, quantityBasis: "suggestion" };

export function getSettings(): Settings {
  const rows = db().prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    runTime: map.runTime ?? DEFAULTS.runTime,
    autoRun: map.autoRun === undefined ? DEFAULTS.autoRun : map.autoRun === "1",
    lookaheadDays: map.lookaheadDays === undefined ? DEFAULTS.lookaheadDays : Number(map.lookaheadDays),
    quantityBasis: map.quantityBasis === "orders" ? "orders" : DEFAULTS.quantityBasis,
  };
}

export function saveSettings(s: Settings): void {
  const put = db().prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  db().transaction(() => {
    put.run("runTime", s.runTime);
    put.run("autoRun", s.autoRun ? "1" : "0");
    put.run("lookaheadDays", String(s.lookaheadDays));
    put.run("quantityBasis", s.quantityBasis);
  })();
}

// ---- product register (keyed by article number) ----
export function getRegister(): Register {
  const rows = db().prepare("SELECT id, info FROM products").all() as { id: string; info: string }[];
  return sanitizeRegister(Object.fromEntries(rows.map((r) => [r.id, JSON.parse(r.info)])));
}

/** Replaces the whole register. */
export function saveRegister(register: Register): void {
  const clean = sanitizeRegister(register);
  const put = db().prepare("INSERT INTO products (id, info) VALUES (?, ?)");
  db().transaction(() => {
    db().prepare("DELETE FROM products").run();
    for (const [id, info] of Object.entries(clean)) put.run(id, JSON.stringify(info));
  })();
}

// ---- plan runs ----
export interface PlanRun {
  id: number;
  createdAt: string;
  planDate: string;
  trigger: "manual" | "scheduled";
  status: "ok" | "error";
  error: string | null;
  sourceLabel: string | null;
  sourceVersion: string | null;
  result: PlanResult | null;
}

/** A manual run within this many ms of the previous manual run for the same plan date replaces it (a burst of register edits stores one plan). */
const COALESCE_MS = 60_000;

export function insertPlanRun(run: Omit<PlanRun, "id">): number {
  if (run.trigger === "manual") {
    const last = db().prepare("SELECT id, created_at, plan_date, trigger FROM plan_runs ORDER BY id DESC LIMIT 1").get() as { id: number; created_at: string; plan_date: string; trigger: string } | undefined;
    if (last && last.trigger === "manual" && last.plan_date === run.planDate && Date.parse(run.createdAt) - Date.parse(last.created_at) < COALESCE_MS && Date.parse(run.createdAt) >= Date.parse(last.created_at)) {
      db()
        .prepare("UPDATE plan_runs SET created_at = ?, status = ?, error = ?, source_label = ?, source_version = ?, result_json = ? WHERE id = ?")
        .run(run.createdAt, run.status, run.error, run.sourceLabel, run.sourceVersion, run.result ? JSON.stringify(run.result) : null, last.id);
      return last.id;
    }
  }
  const info = db()
    .prepare(
      `INSERT INTO plan_runs (created_at, plan_date, trigger, status, error, source_label, source_version, result_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(run.createdAt, run.planDate, run.trigger, run.status, run.error, run.sourceLabel, run.sourceVersion, run.result ? JSON.stringify(run.result) : null);
  // keep the table small: only the latest runs are ever read
  db().prepare("DELETE FROM plan_runs WHERE id <= ?").run(Number(info.lastInsertRowid) - MAX_PLAN_RUNS);
  return Number(info.lastInsertRowid);
}

const MAX_PLAN_RUNS = 300;

export function latestPlanRun(): PlanRun | null {
  const r = db().prepare("SELECT * FROM plan_runs ORDER BY id DESC LIMIT 1").get() as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    id: r.id as number,
    createdAt: r.created_at as string,
    planDate: r.plan_date as string,
    trigger: r.trigger as PlanRun["trigger"],
    status: r.status as PlanRun["status"],
    error: (r.error as string) ?? null,
    sourceLabel: (r.source_label as string) ?? null,
    sourceVersion: (r.source_version as string) ?? null,
    result: r.result_json ? (JSON.parse(r.result_json as string) as PlanResult) : null,
  };
}

// ---- inventory movements ----
export interface StoredMovement extends Movement {
  id: number;
  note: string | null;
  source: "manual" | "production_complete";
  createdAt: string;
}

const toMovement = (r: Record<string, unknown>): StoredMovement => ({
  id: r.id as number,
  productId: r.product_id as string,
  date: r.date as string,
  kind: r.kind as MovementKind,
  quantity: r.quantity as number,
  note: (r.note as string) ?? null,
  source: r.source as StoredMovement["source"],
  createdAt: r.created_at as string,
});

/** True if "production completed" was recorded for this product and day (manual production entries are then refused). */
export function hasProductionCompletion(productId: string, date: string): boolean {
  return !!db().prepare("SELECT 1 FROM inventory_movements WHERE product_id = ? AND date = ? AND kind = 'production' AND source = 'production_complete' LIMIT 1").get(productId, date);
}

export function insertMovement(m: Movement & { note?: string | null; source?: StoredMovement["source"] }, now: Date = new Date()): StoredMovement {
  const info = db()
    .prepare("INSERT INTO inventory_movements (product_id, date, kind, quantity, note, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(m.productId, m.date, m.kind, m.quantity, m.note ?? null, m.source ?? "manual", now.toISOString());
  return toMovement(db().prepare("SELECT * FROM inventory_movements WHERE id = ?").get(info.lastInsertRowid) as Record<string, unknown>);
}

export function listMovements(filter: { productId?: string; from?: string; to?: string } = {}): StoredMovement[] {
  const where: string[] = [];
  const args: string[] = [];
  if (filter.productId) (where.push("product_id = ?"), args.push(filter.productId));
  if (filter.from) (where.push("date >= ?"), args.push(filter.from));
  if (filter.to) (where.push("date <= ?"), args.push(filter.to));
  const sql = `SELECT * FROM inventory_movements ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY date, id`;
  return (db().prepare(sql).all(...args) as Record<string, unknown>[]).map(toMovement);
}

/** "Production completed": the actual quantity for a product and day. Posting again replaces the earlier completion. */
export function replaceProductionCompletion(productId: string, date: string, quantity: number, now: Date = new Date()): StoredMovement {
  return db().transaction(() => {
    // A completion is the actual quantity for the day: it replaces an earlier completion and any manual production entry.
    db().prepare("DELETE FROM inventory_movements WHERE product_id = ? AND date = ? AND kind = 'production'").run(productId, date);
    return insertMovement({ productId, date, kind: "production", quantity, source: "production_complete" }, now);
  })();
}

// ---- product parameters ----
const PARAM_COLUMNS: Record<ParamKey, string> = {
  safety: "safety", minLevel: "min_level", maxLevel: "max_level", batchSize: "batch_size",
  leadTimeDays: "lead_time_days", capacity: "capacity", coverageDays: "coverage_days", reserve: "reserve",
};

export function getAllParams(): Record<string, ProductParams> {
  const rows = db().prepare("SELECT * FROM product_params").all() as Record<string, unknown>[];
  return Object.fromEntries(rows.map((r) => [r.product_id as string, rowToParams(r)]));
}

const rowToParams = (r: Record<string, unknown>): ProductParams =>
  Object.fromEntries(PARAM_KEYS.map((k) => [k, (r[PARAM_COLUMNS[k]] as number | null) ?? null])) as unknown as ProductParams;

export function getParams(productId: string): ProductParams {
  const r = db().prepare("SELECT * FROM product_params WHERE product_id = ?").get(productId) as Record<string, unknown> | undefined;
  return r ? rowToParams(r) : { ...EMPTY_PARAMS };
}

/** Sets the given fields (null clears one back to its assumed default); fields left out are unchanged. */
export function saveParams(productId: string, changes: Partial<ProductParams>): ProductParams {
  const next = { ...getParams(productId), ...changes };
  db()
    .prepare(
      `INSERT INTO product_params (product_id, safety, min_level, max_level, batch_size, lead_time_days, capacity, coverage_days, reserve)
       VALUES (@id, @safety, @minLevel, @maxLevel, @batchSize, @leadTimeDays, @capacity, @coverageDays, @reserve)
       ON CONFLICT(product_id) DO UPDATE SET safety = @safety, min_level = @minLevel, max_level = @maxLevel, batch_size = @batchSize,
         lead_time_days = @leadTimeDays, capacity = @capacity, coverage_days = @coverageDays, reserve = @reserve`,
    )
    .run({ id: productId, ...next });
  return next;
}

// ---- production group override (the planner's manual pick for line 1 / 2) ----
// Stored per plan date ("YYYY-MM-DD|Group"), so a pick made for one day never leaks into the next day's plan.
export function getGroupOverrides(planDate: string): { 1?: string; 2?: string } {
  const out: { 1?: string; 2?: string } = {};
  for (const line of [1, 2] as const) {
    const row = db().prepare("SELECT value FROM settings WHERE key = ?").get(`groupOverride${line}`) as { value: string } | undefined;
    const [date, ...group] = (row?.value ?? "").split("|");
    if (date === planDate && group.join("|") !== "") out[line] = group.join("|");
  }
  return out;
}

/** group = null (or empty) goes back to automatic. */
export function saveGroupOverride(line: 1 | 2, planDate: string, group: string | null): void {
  const key = `groupOverride${line}`;
  if (!group || group.trim() === "") db().prepare("DELETE FROM settings WHERE key = ?").run(key);
  else db().prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, `${planDate}|${group.trim().slice(0, 60)}`);
}
