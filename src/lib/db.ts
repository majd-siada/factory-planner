// SQLite storage: one small file (data/planner.db). Enough for one factory and
// a few users; can move to PostgreSQL later if the app becomes multi-factory.
import Database from "better-sqlite3";
import path from "node:path";
import { DEFAULT_LOOKAHEAD_DAYS, type PlanResult, type QuantityBasis } from "./planning";
import { sanitizeRegister, type Register } from "./products";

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
  `);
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

export function insertPlanRun(run: Omit<PlanRun, "id">): number {
  const info = db()
    .prepare(
      `INSERT INTO plan_runs (created_at, plan_date, trigger, status, error, source_label, source_version, result_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(run.createdAt, run.planDate, run.trigger, run.status, run.error, run.sourceLabel, run.sourceVersion, run.result ? JSON.stringify(run.result) : null);
  return Number(info.lastInsertRowid);
}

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
