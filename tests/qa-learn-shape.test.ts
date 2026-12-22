// QA learn: the synthetic "learn from history" workbook (made-up; generated into a temp dir, never committed) has the shape the learning tests rely on.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseWorkbook } from "@/lib/order-source";
import { isWeekSheet, parseWeekSheet, type Cell } from "@/lib/planning";
// @ts-ignore untyped generator module
import { HELPERS, LEARN_TRUTH, LEARN_WEEKS, makeLearnWorkbook } from "./e2e/synth-workbook.mjs";

const dir = mkdtempSync(path.join(os.tmpdir(), "qa-learn-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let sheets: { name: string; rows: Cell[][] }[] = [];
beforeAll(async () => { const f = path.join(dir, "learn.xlsx"); await makeLearnWorkbook(f, { ballast: 20 }); sheets = await parseWorkbook(readFileSync(f)); }, 120000);
const names = (sheet: string) => parseWeekSheet(sheet, sheets.find((s) => s.name === sheet)!.rows).products.map((p) => p.name);

describe("learn workbook shape", () => {
  it("104 week sheets (incl. 653 and 701) + template + 12 helpers; only the weeks are week sheets", () => {
    expect(LEARN_WEEKS).toHaveLength(104);
    expect(sheets).toHaveLength(104 + 1 + HELPERS.length);
    expect(sheets.filter(isWeekSheet).map((s) => s.name)).toEqual(LEARN_WEEKS);
  });
  it("no parse problems on any week sheet", () => {
    expect(LEARN_WEEKS.flatMap((w: string) => parseWeekSheet(w, sheets.find((s) => s.name === w)!.rows).problems.map((p) => `${w}:${p.kind}`))).toEqual([]);
  });
  it("special products: gone stops, back is absent in the middle, fresh only at the end, hinkar and thin exist", () => {
    const has = (w: string, n: string) => names(w).includes(n);
    expect(has("503", LEARN_TRUTH.gone)).toBe(true); expect(has("701", LEARN_TRUTH.gone)).toBe(false);
    expect(has("503", LEARN_TRUTH.back)).toBe(true); expect(has("620", LEARN_TRUTH.back)).toBe(false); expect(has("701", LEARN_TRUTH.back)).toBe(true);
    expect(has("503", LEARN_TRUTH.fresh)).toBe(false); expect(has("701", LEARN_TRUTH.fresh)).toBe(true);
    expect(has("653", LEARN_TRUTH.hinkar)).toBe(true);
    for (const t of LEARN_TRUTH.thin) expect(has("653", t)).toBe(true);
  });
});
