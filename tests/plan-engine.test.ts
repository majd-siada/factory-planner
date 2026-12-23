// The shared browser-safe engine: same JSON as the routes, no Node-only imports reachable, worked example unchanged.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { MAX_BROWSER_UPLOAD_BYTES, MAX_UPLOAD_BYTES } from "@/lib/limits";
import { parseWorkbook } from "@/lib/order-source";
import { buildKpiResponse, buildPlanResponse, RegisterInvalidError, RequestError, SettingsInvalidError, tryKpiResponse, tryPlanResponse } from "@/lib/plan-engine";
import { buildPlanPdf, tryPlanPdf } from "@/lib/pdf";
import type { Cell } from "@/lib/planning";

process.env.TRIAL_MODE = "1";
const trial = await import("@/app/api/trial/plan/route");
const kpiRoute = await import("@/app/api/kpi/route");
const bytes = new Uint8Array(readFileSync(path.join(import.meta.dirname, "..", "data", "sample-orders.xlsx")));
const sheets = await parseWorkbook(Buffer.from(bytes));
const settings = { capacity: { lines: { 1: { shifts: 2, palletsPerShift: 3, shiftOverrides: {} } } }, finalQuantities: [] };
const register = JSON.stringify({ "100101": { line: 1, cartonCount: 144 } });
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  f.set("file", new File([bytes], "orders.xlsx"));
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const send = (fields: Record<string, string>) => trial.POST(new Request("http://x/api/trial/plan", { method: "POST", body: form(fields) }));

describe("engine == routes", () => {
  it("plan: buildPlanResponse returns exactly what POST /api/trial/plan returns", async () => {
    for (const lang of ["sv", "en"] as const) {
      const r = await send({ date: "2026-12-22", lang, lookahead: "1", register, settings: JSON.stringify(settings) });
      expect(r.status).toBe(200);
      const viaRoute = await r.json();
      const viaEngine = JSON.parse(JSON.stringify(buildPlanResponse({ sheets, date: "2026-12-22", lang, lookahead: 1, register: JSON.parse(register), settings })));
      expect(viaEngine).toEqual(viaRoute);
    }
  });
  it("KPI: buildKpiResponse returns exactly what POST /api/kpi returns", async () => {
    const r = await kpiRoute.POST(new Request("http://x/api/kpi", { method: "POST", body: form({ from: "2026-12-14", to: "2026-12-27", line: "1", lang: "sv", register, settings: JSON.stringify(settings) }) }));
    expect(r.status).toBe(200);
    const viaEngine = JSON.parse(JSON.stringify(buildKpiResponse({ sheets, from: "2026-12-14", to: "2026-12-27", line: 1, lang: "sv", register: JSON.parse(register), settings })));
    expect(viaEngine).toEqual(await r.json());
  });
  it("PDF: buildPlanPdf has the same structure as the route's PDF (pages, size, header) and is a valid PDF", async () => {
    const r = await send({ date: "2026-12-22", lang: "sv", format: "pdf", register, settings: JSON.stringify(settings) });
    expect(r.headers.get("content-type")).toBe("application/pdf");
    const route = await PDFDocument.load(new Uint8Array(await r.arrayBuffer()));
    const out = await buildPlanPdf({ sheets, date: "2026-12-22", lang: "sv", register: JSON.parse(register), settings, sourceLabel: "orders.xlsx" });
    expect(new TextDecoder().decode(out.slice(0, 5))).toBe("%PDF-");
    const engine = await PDFDocument.load(out);
    expect(engine.getPageCount()).toBe(route.getPageCount());
    expect(engine.getPages().map((p) => p.getSize())).toEqual(route.getPages().map((p) => p.getSize()));
  });
  it("refuses like the routes do: 400 codes and 422 error lists", () => {
    expect(() => buildPlanResponse({ sheets, date: "2026-02-30" })).toThrow(new RequestError("invalid_date"));
    expect(() => buildPlanResponse({ sheets, settings: { finalQuantities: [{ date: "2026-12-22", productId: "1", quantity: -1 }] } })).toThrow(SettingsInvalidError);
    expect(() => buildPlanResponse({ sheets, register: { "bad id!": { name: "x" } } })).toThrow(RegisterInvalidError);
    expect(() => buildPlanResponse({ sheets, columnMap: { id: -1 } })).toThrow(SettingsInvalidError);
    expect(() => buildKpiResponse({ sheets, from: "2026-12-14", to: "2026-12-01" })).toThrow(new RequestError("invalid_range"));
    expect(() => buildKpiResponse({ sheets, from: "2026-12-14", to: "2026-12-20", line: 9 })).toThrow(new RequestError("invalid_line"));
  });
  it("the browser limit is 10 MB and the server keeps 4 MB", () => {
    expect(MAX_BROWSER_UPLOAD_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_UPLOAD_BYTES).toBe(4 * 1024 * 1024);
  });
});

describe("worked example through the engine: on hand 700, reserve 1000, orders 4000 -> 4320", () => {
  it("quantity 4320 = 30 pallets x 144, same explanation as before", () => {
    const rows = [["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1"], [1, "Hummus A", 700, 0, 0, 4000]] as Cell[][];
    const out = buildPlanResponse({ sheets: [{ name: "652", rows }], date: "2026-12-21", lang: "en", lookahead: 0, register: { "1": { name: "Hummus A", line: 1, cartonCount: 144, reserve: 1000, safety: 0, coverageDays: 1 } } });
    const item = out.lines.flatMap((l) => l.items)[0];
    expect(item).toMatchObject({ quantity: 4320, netRequirement: 4300, rounded: 4320, pallets: 30, palletSize: 144, reserve: 1000, available: -300 });
    expect(item.explanation).toBe("Stock -300 (on hand 700, reserve 1000, reserved 0, incoming 0); orders next 1 day 4000; safety 0; target 4000; required 4300 -> rounded to 4320 = 30 pallets x 144.");
  });
});

// Guard: nothing reachable from the browser entry points may import a Node-only module.
describe("browser-safe import graph", () => {
  const root = path.join(import.meta.dirname, "..", "src", "lib");
  const BANNED = [/^node:/, /^(fs|path|os|crypto|child_process|stream|buffer|util|http|https|zlib)(\/|$)/, /^better-sqlite3$/, /^next(\/|$)/, /^xlsx$/, /^exceljs$/, /^@\//];
  const importsOf = (file: string): { spec: string; typeOnly: boolean }[] => {
    const src = readFileSync(file, "utf8");
    const found: { spec: string; typeOnly: boolean }[] = [];
    for (const m of src.matchAll(/(^|\n)\s*(import|export)\s+(type\s+)?([^;]*?)\bfrom\s+["']([^"']+)["']/g)) found.push({ spec: m[5], typeOnly: !!m[3] });
    for (const m of src.matchAll(/(^|\n)\s*import\s+["']([^"']+)["']/g)) found.push({ spec: m[2], typeOnly: false });
    for (const m of src.matchAll(/\b(?:require|import)\(\s*["']([^"']+)["']\s*\)/g)) found.push({ spec: m[1], typeOnly: false });
    return found;
  };
  const reachable = (entry: string) => {
    const seen = new Map<string, string[]>();
    const walk = (file: string) => {
      if (seen.has(file)) return;
      const bad: string[] = [];
      seen.set(file, bad);
      for (const { spec, typeOnly } of importsOf(file)) {
        if (typeOnly) continue; // erased by the compiler
        if (spec.startsWith(".")) {
          const target = path.resolve(path.dirname(file), spec);
          const real = [`${target}.ts`, path.join(target, "index.ts")].find(existsSync);
          if (real) walk(real);
          else bad.push(spec);
        } else if (BANNED.some((re) => re.test(spec))) bad.push(spec);
      }
    };
    walk(path.join(root, entry));
    return seen;
  };
  it.each(["plan-engine.ts", "pdf.ts", "learn.ts", "learn-validation.ts", "stock-build.ts", "outlook.ts", "learn-build.ts", "saldo.ts", "backtest.ts", "outlook-sim.ts"])("%s reaches no node:*, fs, database, scheduler or next/* module", (entry) => {
    const graph = reachable(entry);
    expect([...graph.keys()].map((f) => path.basename(f))).not.toEqual(expect.arrayContaining(["db.ts"]));
    expect([...graph.keys()].map((f) => path.basename(f))).not.toEqual(expect.arrayContaining(["scheduler.ts"]));
    expect([...graph.keys()].map((f) => path.basename(f))).not.toEqual(expect.arrayContaining(["order-source.ts"]));
    const offenders = [...graph.entries()].filter(([, bad]) => bad.length > 0).map(([f, bad]) => `${path.basename(f)}: ${bad.join(", ")}`);
    expect(offenders).toEqual([]);
    expect(graph.size).toBeGreaterThan(["learn-validation.ts", "saldo.ts", "stock-build.ts"].includes(entry) ? 0 : 10); // the walk really followed the imports
  });
});

describe("result-style wrappers (no exceptions)", () => {
  it("tryPlanResponse / tryKpiResponse / tryPlanPdf return { ok } with the HTTP-style refusals", async () => {
    const ok = tryPlanResponse({ sheets, date: "2026-12-22" });
    expect(ok.ok).toBe(true);
    expect(tryPlanResponse({ sheets, date: "nope" })).toEqual({ ok: false, status: 400, error: "invalid_date" });
    expect(tryPlanResponse({ sheets, settings: { finalQuantities: [{ date: "2026-12-22", productId: "1", quantity: 1.5 }] } })).toEqual({ ok: false, status: 422, errors: [{ path: "finalQuantities.0.quantity", code: "not_whole" }] });
    expect(tryKpiResponse({ sheets, from: "2026-12-14", to: "2026-12-01" })).toEqual({ ok: false, status: 400, error: "invalid_range" });
    expect((await tryPlanPdf({ sheets, date: "2026-12-22" })).ok).toBe(true);
    expect(await tryPlanPdf({ sheets, date: "x" })).toEqual({ ok: false, status: 400, error: "invalid_date" });
  });
});

describe("trailing block headers", () => {
  it.each(["Antal", "antal", "Order", "Order total", "Order totalt", "Total order", "Totalt", "Ordersumma"])("'%s' after the customers is not a dropped customer column", (h) => {
    const rows = [["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan MÅN", "K1", "Order", h, "Pris", "Summa"], [1, "Hummus A", 0, 0, 0, 5, 5, 5, 12, 60]] as Cell[][];
    const out = buildPlanResponse({ sheets: [{ name: "652", rows }], date: "2026-12-21", lang: "en" });
    expect(out.problemsDetail.filter((p) => p.kind === "columns_dropped")).toEqual([]);
  });
});
