// SQLite storage: one small file (data/planner.db). Enough for one factory and
// a few users; can move to PostgreSQL later if the app becomes multi-factory.
import Database from "better-sqlite3";
import path from "node:path";
import { DEFAULT_LOOKAHEAD_DAYS, type Line, type PlanResult } from "./planning";

const globalForDb = globalThis as unknown as { plannerDb?: Database.Database };

function open(): Database.Database {
  const db = new Database(process.env.DB_FILE ?? path.join(process.cwd(), "data", "planner.db"));
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS product_lines (product TEXT PRIMARY KEY /* article number */, line INTEGER NOT NULL CHECK (line BETWEEN 1 AND 4));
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
}
const DEFAULTS: Settings = { runTime: "15:00", autoRun: true, lookaheadDays: DEFAULT_LOOKAHEAD_DAYS };

export function getSettings(): Settings {
  const rows = db().prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    runTime: map.runTime ?? DEFAULTS.runTime,
    autoRun: map.autoRun === undefined ? DEFAULTS.autoRun : map.autoRun === "1",
    lookaheadDays: map.lookaheadDays === undefined ? DEFAULTS.lookaheadDays : Number(map.lookaheadDays),
  };
}

export function saveSettings(s: Settings): void {
  const put = db().prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  db().transaction(() => {
    put.run("runTime", s.runTime);
    put.run("autoRun", s.autoRun ? "1" : "0");
    put.run("lookaheadDays", String(s.lookaheadDays));
  })();
}

// ---- product -> line ----
export function getProductLines(): Record<string, Line> {
  const rows = db().prepare("SELECT product, line FROM product_lines").all() as { product: string; line: Line }[];
  return Object.fromEntries(rows.map((r) => [r.product, r.line]));
}

export function saveProductLines(lines: Record<string, Line | null>): void {
  const put = db().prepare("INSERT INTO product_lines (product, line) VALUES (?, ?) ON CONFLICT(product) DO UPDATE SET line = excluded.line");
  const del = db().prepare("DELETE FROM product_lines WHERE product = ?");
  db().transaction(() => {
    for (const [product, line] of Object.entries(lines)) {
      if (line) put.run(product, line);
      else del.run(product);
    }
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
