// Diagnostic on the REAL workbook (REAL_ORDERS_FILE): why the customer sum of a day block differs from the sheet's "Ordersum." cell. Prints COUNTS only.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { parseWorkbook } from "@/lib/order-source";
import { weekSheetsOf } from "@/lib/learn";
import { diagnoseOrdersum } from "./helpers/ordersum-diagnostic";

vi.setConfig({ testTimeout: 600_000 });
describe.skipIf(!process.env.REAL_ORDERS_FILE)("Ordersum vs customer columns (real file)", () => {
  it("prints the categories", async () => {
    const sheets = await parseWorkbook(readFileSync(process.env.REAL_ORDERS_FILE!));
    const c = diagnoseOrdersum(weekSheetsOf(sheets, new Date()).map((w) => w.sheet));
    process.stderr.write(`\n${Object.entries(c).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}: ${v}`).join("\n")}\n`);
    expect(c["cells compared"]).toBeGreaterThan(0);
  });
});
