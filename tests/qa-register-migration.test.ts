// QA: a database from an OLDER release must keep its register data and keep working after the register feature.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "qa-migrate-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function openWith(setup: (d: Database.Database) => void) {
  const file = path.join(dir, `m-${Math.random().toString(36).slice(2)}.db`);
  const seed = new Database(file);
  setup(seed);
  seed.close();
  process.env.DB_FILE = file;
  (globalThis as { plannerDb?: unknown }).plannerDb = undefined; // force a fresh connection
  return import("@/lib/db");
}

describe("migration keeps old data", () => {
  it("old product_lines table (line only) moves into the register", async () => {
    const db = await openWith((d) => {
      d.exec("CREATE TABLE product_lines (product TEXT PRIMARY KEY, line INTEGER); INSERT INTO product_lines VALUES ('100101', 1), ('100201', 2);");
    });
    expect(db.getRegister()).toMatchObject({ "100101": { line: 1 }, "100201": { line: 2 } });
  });

  it("a register saved by the previous release (info JSON, no group/reserve) loads unchanged", async () => {
    const db = await openWith((d) => {
      d.exec("CREATE TABLE products (id TEXT PRIMARY KEY, info TEXT NOT NULL);");
      d.prepare("INSERT INTO products VALUES (?, ?)").run("100101", JSON.stringify({ line: 1, allergen: "Sesam", brand: "Sevan", spec: "275gx6", marking: "EKO", unit: "dfp", kgPerCarton: 1.65 }));
    });
    expect(db.getRegister()["100101"]).toMatchObject({ line: 1, allergen: "Sesam", brand: "Sevan", spec: "275gx6", marking: "EKO", unit: "dfp", kgPerCarton: 1.65 });
  });

  it.fails("BUG#R2 (remove .fails when fixed): product_params from the inventory release (before the reserve column) gets the column and keeps its values", async () => {
    const db = await openWith((d) => {
      d.exec(`CREATE TABLE product_params (product_id TEXT PRIMARY KEY, safety REAL, min_level REAL, max_level REAL, batch_size REAL, lead_time_days REAL, capacity REAL, coverage_days REAL);
              INSERT INTO product_params VALUES ('100101', 90, NULL, 900, 144, 1, NULL, 3);`);
    });
    expect(db.getParams("100101")).toMatchObject({ safety: 90, maxLevel: 900, batchSize: 144, leadTimeDays: 1, coverageDays: 3 });
    expect(db.getParams("100101").reserve).toBeNull();
    db.saveParams("100101", { reserve: 25 });
    expect(db.getParams("100101")).toMatchObject({ reserve: 25, safety: 90, batchSize: 144 });
    expect(db.getAllParams()["100101"].reserve).toBe(25);
  });

  it("opening twice is harmless (migration is idempotent)", async () => {
    const db = await openWith(() => {});
    db.saveRegister({ "1": { line: 1 } });
    (globalThis as { plannerDb?: unknown }).plannerDb = undefined;
    const again = await import("@/lib/db");
    expect(again.getRegister()["1"]).toMatchObject({ line: 1 });
  });
});
