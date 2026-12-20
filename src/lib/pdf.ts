// Builds the printable plan as a PDF (A4, one page per plan; continues onto
// more pages only if the plan is long).
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { isoWeek } from "./dates";
import type { PlanRun } from "./db";
import { formatPlanDate, formatTimestamp, t, type Lang } from "./i18n";

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 50;

/** The built-in PDF fonts cover Western European letters (å, ä, ö, é...). Anything else becomes "?". */
function safeText(font: PDFFont, text: string): string {
  let out = "";
  for (const ch of text) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      out += "?";
    }
  }
  return out;
}

export async function planPdf(run: PlanRun, lang: Lang): Promise<Uint8Array> {
  const tr = t(lang);
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle(`${tr.planFor} ${run.planDate}`);

  let page: PDFPage = doc.addPage(A4);
  let y = A4[1] - MARGIN;
  const width = A4[0] - 2 * MARGIN;

  const ensureSpace = (needed: number) => {
    if (y - needed < MARGIN + 30) {
      page = doc.addPage(A4);
      y = A4[1] - MARGIN;
    }
  };
  const text = (s: string, x: number, size: number, font = regular, color = rgb(0, 0, 0)) =>
    page.drawText(safeText(font, s), { x, y, size, font, color });
  const textRight = (s: string, right: number, size: number, font = regular) => {
    const safe = safeText(font, s);
    page.drawText(safe, { x: right - font.widthOfTextAtSize(safe, size), y, size, font });
  };

  // Title
  const date = formatPlanDate(run.planDate, lang);
  text(`${tr.planFor} ${date}`, MARGIN, 18, bold);
  y -= 22;
  const result = run.result!;
  text(`${tr.week} ${isoWeek(run.planDate)} \u00b7 ${tr.ruleExplain(result.lookaheadDays ?? 1)}`, MARGIN, 10, regular, rgb(0.35, 0.35, 0.35));
  y -= 30;

  // Right edges of the number columns.
  const right = MARGIN + width - 8;
  const COL = { suggested: right, ahead: right - 70, orders: right - 140, stock: right - 200 };
  const fit = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}\u2026` : s);
  for (const { line, items } of result.lines) {
    ensureSpace(60);
    page.drawRectangle({ x: MARGIN, y: y - 6, width, height: 22, color: rgb(0.92, 0.92, 0.92) });
    text(`${tr.line} ${line} \u2013 ${tr.lineNames[line]}`, MARGIN + 8, 13, bold);
    textRight(tr.colStock, COL.stock, 9, bold);
    textRight(tr.colOrders, COL.orders, 9, bold);
    textRight(tr.colAhead, COL.ahead, 9, bold);
    textRight(tr.colSuggested, COL.suggested, 9, bold);
    y -= 26;
    if (items.length === 0) {
      text(tr.nothingOnLine, MARGIN + 8, 11, regular, rgb(0.45, 0.45, 0.45));
      y -= 18;
    }
    for (const item of items) {
      ensureSpace(18);
      text(fit(item.product, 44), MARGIN + 8, 10.5);
      textRight(String(item.stock), COL.stock, 10.5);
      textRight(String(item.orders), COL.orders, 10.5);
      textRight(String(item.ordersAhead), COL.ahead, 10.5);
      textRight(String(item.cartons), COL.suggested, 12, bold);
      y -= 6;
      page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + width, y }, thickness: 0.5, color: rgb(0.8, 0.8, 0.8) });
      y -= 14;
    }
    y -= 12;
  }

  ensureSpace(20);
  text(tr.total, MARGIN + 8, 12, bold);
  textRight(String(result.totalCartons), MARGIN + width - 8, 12, bold);
  y -= 30;

  if (result.problems.length > 0) {
    ensureSpace(40);
    text(tr.problems, MARGIN, 12, bold, rgb(0.6, 0.1, 0.1));
    y -= 18;
    for (const p of result.problems) {
      ensureSpace(16);
      text(`\u2022 ${tr.problem(p)}`.slice(0, 120), MARGIN + 4, 9.5);
      y -= 14;
    }
  }

  // Footer on every page: when the plan was made and from which file version.
  const footer = `${tr.createdAt} ${formatTimestamp(run.createdAt)} \u00b7 ${tr.source}: ${run.sourceLabel ?? "-"} (${tr.fileVersion} ${run.sourceVersion ? formatTimestamp(run.sourceVersion) : "-"})`;
  for (const p of doc.getPages()) {
    p.drawText(safeText(regular, footer), { x: MARGIN, y: MARGIN - 20, size: 8, font: regular, color: rgb(0.4, 0.4, 0.4) });
  }

  return doc.save();
}
