// QA: plan runs stored BEFORE the shared-calculation change (no explanation, no reserve/pallet/date/sheet fields)
// must still load from the database and render (PDF, JSON explanation, plan table).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "qa-legacy-"));
process.env.DB_FILE = path.join(dir, "t.db");
process.env.DISABLE_SCHEDULER = "1";
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Exactly the shape the very first release stored: items have no `explanation`, no groups/registerCheck/date/sheet.
const legacyResult = {
  lines: [
    { line: 1, items: [{ id: "100101", product: "Hummus Original 275gx6", cartons: 144, stock: 100, orders: 200, ordersAhead: 44, plannerPlan: 0, quantity: 144, info: { line: 1, spec: "275gx6", unit: "dfp" } }] },
    { line: 2, items: [] }, { line: 3, items: [] }, { line: 4, items: [] },
  ],
  totalCartons: 144,
  products: [{ id: "100101", name: "Hummus Original 275gx6" }],
  lookaheadDays: 1,
  problems: [{ kind: "unknown_product", product: "Foo (1)" }],
};

describe("old stored plan runs", () => {
  it("load from the database untouched", async () => {
    const db = await import("@/lib/db");
    db.insertPlanRun({ createdAt: "2026-01-05T10:00:00.000Z", planDate: "2026-01-06", trigger: "manual", status: "ok", error: null, sourceLabel: "old.xlsx", sourceVersion: null, result: legacyResult as never });
    const run = db.latestPlanRun()!;
    expect(run.status).toBe("ok");
    expect(run.result!.lines[0].items[0]).toMatchObject({ id: "100101", cartons: 144, quantity: 144 });
    expect(run.result!.groups).toBeUndefined();
    expect(run.result!.sheet).toBeUndefined();
  });
  it.each(["sv", "en"] as const)("the PlayPlan PDF renders in %s", async (lang) => {
    const db = await import("@/lib/db");
    const { planPdf } = await import("@/lib/pdf");
    const bytes = await planPdf(db.latestPlanRun()!, lang);
    expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(1000);
  });
  it("the plan table renders without the new fields (no crash, shows the product and quantity)", async () => {
    const { PlanView } = await import("@/app/plan-view");
    const { t, trialLabels } = await import("@/lib/i18n");
    const html = renderToStaticMarkup(createElement(PlanView, { lines: legacyResult.lines as never, totalCartons: 144, problems: ["x"], ruleText: "rule", labels: trialLabels("sv") as never }));
    expect(html).toContain("Hummus Original 275gx6");
    expect(html).toContain("144");
    expect(typeof t("en").planFor).toBe("string");
  });
  it("explainSuggestion still explains old items in both languages", async () => {
    const { explainSuggestion } = await import("@/lib/planning");
    const item = legacyResult.lines[0].items[0];
    expect(explainSuggestion(item, 1, "en")).toContain("144");
    expect(explainSuggestion(item, 1, "sv")).toContain("144");
  });
});
