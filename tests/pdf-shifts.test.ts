import { PDFArray, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { planPdf } from "@/lib/pdf";
import { planWithRegister } from "@/lib/plan-extras";
import { resolveInfo, type Register } from "@/lib/products";
import type { Cell } from "@/lib/planning";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings-types";

/** The text of every page of a pdf-lib document made by planPdf (WinAnsi hex strings in Tj operators). */
async function pagesText(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((page) => {
    const contents = page.node.lookup(PDFName.of("Contents"));
    const streams = contents instanceof PDFArray ? contents.asArray().map((r) => doc.context.lookup(r)) : [contents];
    return streams
      .filter((s): s is PDFRawStream => s instanceof PDFRawStream)
      .map((s) => Buffer.from(decodePDFRawStream(s).decode()).toString("latin1"))
      .join("\n")
      .split("\n")
      .flatMap((l) => (l.match(/<([0-9A-Fa-f]+)>\s*Tj/g) ?? []).map((m) => Buffer.from(m.replace(/<|>|\s*Tj/g, ""), "hex").toString("latin1")))
      .join(" | ");
  });
}

const HEADER = ["Artikelnr", "Artikel", "Inv. Jeeves", "Ordersum.", "Plan TIS", "K2"];
const P = (id: number, name: string, tue: number): Cell[] => [id, name, 0, 0, 0, tue];
const sheets = [{ name: "652", rows: [HEADER, P(1, "Hummus A 150gx6", 80), P(2, "Hummus B 150gx6", 60), P(3, "Hummus C 150gx6", 50), P(5, "Hinkar 2,5 kg", 30)] as Cell[][] }];
const register: Register = { "1": { line: 1, group: "Small", cartonCount: 10, allergen: "Sesam" }, "2": { line: 1, group: "Small", cartonCount: 10, allergen: "Sesam" }, "3": { line: 1, group: "Small", cartonCount: 10, allergen: "" }, "5": { line: 5, cartonCount: 10, allergen: "Sesam" } };
const infoFor = (p: { id: string; name: string }) => ({ ...resolveInfo(register, p.id, p.name), line: register[p.id]?.line });
const settings = (line1: object): AppSettings => ({ ...DEFAULT_SETTINGS, capacity: { lines: { ...DEFAULT_SETTINGS.capacity.lines, 1: { shifts: 2, palletsPerShift: 10, shiftOverrides: {}, ...line1 } } } });
const make = (s: AppSettings) => {
  const result = planWithRegister(sheets, "2026-12-22", infoFor, 0, "suggestion", register, {}, { cartonCounts: { "1": 10, "2": 10, "3": 10, "5": 10 } }, s);
  return { id: 0, createdAt: "2026-12-21T09:00:00.000Z", planDate: "2026-12-22", trigger: "manual" as const, status: "ok" as const, error: null, sourceLabel: "orders.xlsx", sourceVersion: null, result };
};

describe("PlayPlan PDF with shifts", () => {
  it("two shifts: Day plan, then Kväll plan on its own page, Hinkar last numbered 5; allergen order and the over-capacity warning are printed", async () => {
    const pages = await pagesText(await planPdf(make(settings({})), "sv"));
    const all = pages.join("\n");
    const day = pages.findIndex((p) => p.includes("Dagplan"));
    const evening = pages.findIndex((p) => p.includes("Kvällsplan"));
    const hinkar = pages.findIndex((p) => p.includes("5 \u00b7 Hinkar"));
    expect(day).toBe(0);
    expect(evening).toBeGreaterThan(day);
    expect(hinkar).toBeGreaterThan(evening); // Hinkar LAST
    expect(pages[hinkar]).toContain("5 Hinkar");
    expect(all).toContain("Allergenordning");
    expect(all).toContain("! Hummus"); // 8 + 6 + 5 pallets: evening 11 of 10
    expect(all).toContain("över kapacitet");
    expect(pages[evening]).toContain("Hummus B");
    expect(pages[day]).toContain("Hummus A");
    expect(pages[day]).not.toContain("Hummus B"); // the evening items are NOT on the day pages
  });
  it("English titles", async () => {
    const all = (await pagesText(await planPdf(make(settings({})), "en"))).join("\n");
    expect(all).toContain("Day plan");
    expect(all).toContain("Evening plan");
    expect(all).toContain("Allergen order");
  });
  it("one shift everywhere (or old runs without shifts): one flat plan as before, Hinkar still last", async () => {
    const one = await pagesText(await planPdf(make(settings({ shifts: 1 })), "sv"));
    expect(one.join("\n")).not.toContain("Dagplan");
    expect(one.join("\n")).toContain("5 Hinkar");
    const old = make(settings({}));
    delete (old.result as { shifts?: unknown }).shifts;
    const oldPages = await pagesText(await planPdf(old, "en"));
    expect(oldPages.join("\n")).not.toContain("Day plan");
    expect(oldPages.join("\n")).toContain("Hummus A");
  });
  it("no capacity entered: not split, the PDF says so", async () => {
    const all = (await pagesText(await planPdf(make(settings({ palletsPerShift: null })), "sv"))).join("\n");
    expect(all).toContain("ange kapacitet");
    expect(all).toContain("Hummus B");
  });
});

describe("restyled PDF: header, group header rows, signature boxes, Hinkar capacity", () => {
  it("prints the eyebrow, both signature boxes, a group header per line with count and machine set-up, and Hinkar's own over-capacity warning", async () => {
    const base = settings({});
    const s: AppSettings = { ...base, capacity: { lines: { ...base.capacity.lines, 5: { shifts: 1, palletsPerShift: 1, shiftOverrides: {} } } } };
    const pages = await pagesText(await planPdf(make(s), "sv"));
    const all = pages.join("\n");
    expect(all).toContain("PRODUKTIONSSTYRNING / VECKA"); // eyebrow: PRODUCTION CONTROL / WEEK nn
    expect(all).toContain("Signatur-Team Ledare");
    expect(all).toContain("Signatur-Planerare");
    expect(pages[0]).toContain("Hummus \u00b7 Small"); // group header: line and group
    expect(pages[0]).toContain("1 artikel"); // singular for one product
    expect(all).toContain("Omställning: Small"); // machine set-up
    const hinkar = pages.find((p) => p.includes("5 \u00b7 Hinkar"))!;
    expect(hinkar).toContain("! Hinkar"); // 3 pallets of 1: over its own capacity
    expect(hinkar).toContain("över kapacitet");
    expect(hinkar).toContain("5 Hinkar");
  });
  it("English labels", async () => {
    const all = (await pagesText(await planPdf(make(settings({})), "en"))).join("\n");
    for (const w of ["PRODUCTION CONTROL / WEEK", "Signature - planner", "Machine set-up", "products"]) expect(all).toContain(w);
  });
});
