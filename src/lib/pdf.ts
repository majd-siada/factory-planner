// Builds the printable daily plan ("PlayPlan") as a PDF, in the factory's own
// layout: A4 landscape, one table for the production date, grouped by line with
// a running order number per line, blank boxes for cleaning, start-up checks
// and comments, a team-leader signature box and free rows for test runs.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { isoWeek } from "./dates";
import type { PlanRun } from "./plan-run-types";
import { formatTimestamp, t, type Lang } from "./i18n";
import { attempt, computePlanRun, type EngineResult, type PlanEngineInput } from "./plan-engine";
import { localiseShifts } from "./plan-extras";
import type { PlanItem } from "./planning";
import { formatQuantity } from "./products";

const PAGE: [number, number] = [841.89, 595.28]; // A4 landscape
const MARGIN = 28;
// Column widths (sum = page width - 2 * margin), in the order of tr.ppCols.
const WIDTHS = [44, 30, 165, 50, 48, 78, 74, 58, 62, 52, 52, 73];
const HEAD_H = 30;
const ROW_H = 17;
const FREE_ROWS = 4;
// The look (Front end's tokens: teal-green brand, orange-red warning, light grey). Change the colours HERE only.
const hex = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const THEME = {
  brand: hex("#0e7a66"), // teal-green
  brandDark: hex("#0c2d29"), // dark teal
  brandSoft: hex("#e5f3f0"), // light brand tint (group header rows, date chip)
  headerBg: hex("#f1f4f3"), // light-grey table header
  warn: hex("#b8410a"), // orange-red (warnings, over capacity)
  stripe: hex("#f7f9f8"), // zebra rows
  grid: hex("#e1e8e6"), // dividers
  text: hex("#15302b"), // ink
  muted: hex("#5b6f6a"),
  white: rgb(1, 1, 1),
};
const STRIPE = THEME.stripe;
const GRID = THEME.grid;
const GROUP_H = 19; // group header row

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

/** Shorten to fit a width, ending with "…". */
function fit(font: PDFFont, text: string, size: number, width: number): string {
  let s = safeText(font, text);
  if (font.widthOfTextAtSize(s, size) <= width) return s;
  while (s.length > 0 && font.widthOfTextAtSize(`${s}\u2026`, size) > width) s = s.slice(0, -1);
  return `${s}\u2026`;
}

/** Split into lines that fit a width (for the header cells). */
function wrap(font: PDFFont, text: string, size: number, width: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of safeText(font, text).split(" ")) {
    const next = current ? `${current} ${word}` : word;
    if (current && font.widthOfTextAtSize(next, size) > width) {
      lines.push(current);
      current = word;
    } else current = next;
  }
  if (current) lines.push(current);
  return lines;
}

export async function planPdf(run: PlanRun, lang: Lang): Promise<Uint8Array> {
  const tr = t(lang);
  const result = run.result!;
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle(`PlayPlan ${run.planDate}`);

  const xs = WIDTHS.reduce<number[]>((acc, w, i) => [...acc, acc[i] + w], [MARGIN]); // left edge of each column
  const tableW = xs[xs.length - 1] - MARGIN;
  let page!: PDFPage;
  let y = 0;

  const text = (s: string, x: number, yy: number, size: number, font = regular, color = rgb(0, 0, 0)) =>
    page.drawText(safeText(font, s), { x, y: yy, size, font, color });

  const tableHeader = () => {
    page.drawRectangle({ x: MARGIN, y: y - HEAD_H, width: tableW, height: HEAD_H, color: THEME.headerBg });
    page.drawLine({ start: { x: MARGIN, y: y - HEAD_H }, end: { x: MARGIN + tableW, y: y - HEAD_H }, thickness: 1.2, color: THEME.brand });
    tr.ppCols.forEach((label, i) => {
      const lines = wrap(bold, label, 7, WIDTHS[i] - 4).slice(0, 3);
      const top = y - (HEAD_H - lines.length * 8.5) / 2 - 7;
      lines.forEach((l, n) => text(l, xs[i] + 2, top - n * 8.5, 7, bold, THEME.text));
    });
    y -= HEAD_H;
  };

  // Sections: with two-shift lines the plan has a Day plan, then a Kväll (evening) plan, each on its own pages, then Hinkar (line 5) last.
  interface Section {
    title: string | null;
    notes: { text: string; warn?: boolean }[];
    groups: { line: number; items: PlanItem[] }[];
  }
  let current: Section | null = null;
  const sectionHead = (sec: Section | null, repeat: boolean) => {
    if (!sec) return;
    if (sec.title) {
      text(repeat ? `${sec.title} (${tr.ppContinued})` : sec.title, MARGIN, y - 12, 14, bold, THEME.brand);
      y -= 20;
    }
    if (!repeat) {
      for (const n of sec.notes) {
        text(fit(regular, n.text, 8, tableW), MARGIN, y - 8, 8, n.warn ? bold : regular, n.warn ? THEME.warn : THEME.muted);
        y -= 11;
      }
      if (sec.notes.length > 0) y -= 3;
    }
  };

  const newPage = (first: boolean, sec: Section | null = current, repeat = false) => {
    page = doc.addPage(PAGE);
    y = PAGE[1] - MARGIN;
    page.drawRectangle({ x: 0, y: PAGE[1] - 7, width: PAGE[0], height: 7, color: THEME.brand }); // brand bar on every page
    if (first) {
      // Clean header: eyebrow (PRODUCTION CONTROL / WEEK nn), big bold title, one-line subtitle, date chip.
      text(fit(bold, `${tr.ppEyebrow} / ${tr.week} ${isoWeek(run.planDate)}`.toUpperCase(), 8, 400), MARGIN, y - 14, 8, bold, THEME.brand);
      text("PlayPlan", MARGIN, y - 42, 26, bold, THEME.brandDark);
      text(fit(regular, tr.ruleExplain(result.lookaheadDays ?? 1), 8.5, 560), MARGIN, y - 58, 8.5, regular, THEME.muted);
      const chip = `${tr.ppDate} ${run.planDate}`;
      const cw = bold.widthOfTextAtSize(safeText(bold, chip), 10) + 20;
      page.drawRectangle({ x: PAGE[0] - MARGIN - cw, y: y - 40, width: cw, height: 24, color: THEME.brandSoft, borderColor: THEME.brand, borderWidth: 0.8 });
      text(chip, PAGE[0] - MARGIN - cw + 10, y - 32, 10, bold, THEME.brandDark);
      y -= 76;
    } else {
      text(`PlayPlan \u00b7 ${run.planDate}`, MARGIN, y - 14, 10, bold, THEME.brandDark);
      y -= 24;
    }
    sectionHead(sec, repeat);
    tableHeader();
  };

  const ensureRow = () => {
    if (y - ROW_H < MARGIN + 20) newPage(false, current, true);
  };

  let stripe = false;
  const row = (cells: string[], opts: { bold?: boolean; box?: boolean } = {}) => {
    ensureRow();
    if (stripe) page.drawRectangle({ x: MARGIN, y: y - ROW_H, width: tableW, height: ROW_H, color: STRIPE });
    stripe = !stripe;
    cells.forEach((c, i) => {
      if (!c) return;
      const font = opts.bold && i === 5 ? bold : regular;
      text(fit(font, c, 8, WIDTHS[i] - 5), xs[i] + 3, y - ROW_H + 5.5, 8, font);
    });
    if (opts.box) {
      // Tick box for the start-up / changeover checks.
      const cx = xs[10] + WIDTHS[10] / 2 - 4.5;
      page.drawRectangle({ x: cx, y: y - ROW_H + 4, width: 9, height: 9, borderColor: THEME.muted, borderWidth: 0.7 });
    }
    // Grid: bottom line and column separators.
    page.drawLine({ start: { x: MARGIN, y: y - ROW_H }, end: { x: MARGIN + tableW, y: y - ROW_H }, thickness: 0.4, color: GRID });
    for (const x of xs) page.drawLine({ start: { x, y }, end: { x, y: y - ROW_H }, thickness: 0.4, color: GRID });
    y -= ROW_H;
  };

  // Group header row: the line (and its production group), the number of products and the machine set-up.
  const groupHeader = (title: string, count: number, setup: string) => {
    if (y - GROUP_H - ROW_H < MARGIN + 20) newPage(false, current, true);
    page.drawRectangle({ x: MARGIN, y: y - GROUP_H, width: tableW, height: GROUP_H, color: THEME.brandSoft });
    page.drawRectangle({ x: MARGIN, y: y - GROUP_H, width: 3, height: GROUP_H, color: THEME.brand });
    text(fit(bold, title, 9, 330), MARGIN + 9, y - GROUP_H + 6, 9, bold, THEME.brand);
    text(`${count} ${count === 1 ? tr.ppProductOne : tr.ppProducts}`, MARGIN + 350, y - GROUP_H + 6, 8, regular, THEME.text);
    text(fit(regular, `${tr.ppSetup}: ${setup}`, 8, tableW - 450), MARGIN + 440, y - GROUP_H + 6, 8, bold, THEME.text);
    y -= GROUP_H;
    stripe = false;
  };

  // ---- sections ----
  const shifts = result.shifts ? localiseShifts(result.shifts, lang) : undefined;
  const lineName = (l: number) => tr.ppLineNames[l];
  const notesFor = (lines: number[], shiftName: "day" | "evening" | null): Section["notes"] => {
    const out: Section["notes"] = [];
    for (const s of shifts ?? []) {
      if (!lines.includes(s.line)) continue;
      const list = shiftName === "evening" ? s.allergenOrder.evening : s.allergenOrder.day;
      if (list.length > 1) out.push({ text: `${tr.ppAllergenOrder} ${lineName(s.line)}: ${list.join(" > ")} (${shiftName === "evening" ? s.allergenOrder.changes.evening : s.allergenOrder.changes.day} ${tr.ppAllergenChanges})` });
      if (s.over) out.push({ text: `! ${lineName(s.line)}: ${s.explanation ?? tr.ppOverCapacity}`, warn: true });
      else if (s.warning === "capacity_not_entered" && s.count === 2) out.push({ text: `${lineName(s.line)}: ${s.explanation ?? ""}` });
    }
    return out;
  };
  const twoShift = !!shifts && shifts.some((s) => s.line !== 5 && s.count === 2 && s.day.length + s.evening.length > 0); // only lines that have work this day
  let sections: Section[];
  if (shifts && twoShift) {
    const dayGroups = shifts.filter((s) => s.line !== 5).map((s) => ({ line: s.line, items: s.day }));
    const eveningGroups = shifts.filter((s) => s.line !== 5 && s.count === 2 && s.evening.length > 0).map((s) => ({ line: s.line, items: s.evening }));
    const lineIds = [1, 2, 3, 4];
    sections = [{ title: tr.ppDayPlan, notes: notesFor(lineIds, "day"), groups: dayGroups }];
    if (eveningGroups.length > 0) sections.push({ title: tr.ppEveningPlan, notes: notesFor(eveningGroups.map((g) => g.line), "evening"), groups: eveningGroups });
    const hinkar = result.lines.find((l) => l.line === 5);
    if (hinkar && hinkar.items.length > 0) sections.push({ title: `5 \u00b7 ${lineName(5)}`, notes: notesFor([5], "day"), groups: [{ line: 5, items: hinkar.items }] });
  } else {
    // One shift everywhere (or an old run): one flat plan, in the same allergen order as on the screen.
    const flat = shifts ? shifts.map((s) => ({ line: s.line, items: [...s.day, ...s.evening] })) : result.lines;
    sections = [{ title: null, notes: shifts ? notesFor([1, 2, 3, 4, 5], "day") : [], groups: flat }];
  }

  let any = false;
  sections.forEach((sec, si) => {
    current = sec;
    if (si === 0) newPage(true, sec);
    else newPage(false, sec);
    // One row per product to make, grouped by line; order number restarts on each line.
    for (const { line, items } of sec.groups) {
      // Hinkar (line 5) is always listed, even with a quantity of 0; the other lines only list what is to be made.
      const toMake = items.filter((i: PlanItem) => line === 5 || i.overridden || (i.quantity ?? i.cartons) > 0);
      if (toMake.length > 0) {
        const chosen = result.groups?.find((g) => g.line === line)?.chosen ?? null; // lines 1 and 2 run one group (machine set-up) a day
        groupHeader(line === 5 ? `5 \u00b7 ${lineName(5)}` : chosen ? `${lineName(line)} \u00b7 ${chosen}` : lineName(line), toMake.length, chosen ?? "-");
      }
      toMake.forEach((i, n) => {
        any = true;
        const info = i.info ?? {};
        row([
          i.id,
          String(n + 1),
          i.product,
          line === 5 ? `5 ${lineName(5)}` : lineName(line),
          info.spec ?? "",
          formatQuantity(i.quantity ?? i.cartons, info),
          info.allergen ?? "",
          info.brand ?? "",
          info.marking ?? "",
          "",
          "",
          i.overridden ? `${tr.ppSuggested}: ${i.suggested ?? 0}` : "",
        ], { bold: true, box: true });
      });
    }
  });
  if (!any) row(["", "", tr.nothingOnLine, "", "", "", "", "", "", "", "", ""]);

  // Free rows for test runs and anything added by hand.
  ensureRow();
  y -= 8;
  ensureRow();
  text(tr.ppFreeRows, MARGIN, y - 10, 8, bold);
  y -= 14;
  stripe = false;
  for (let n = 0; n < FREE_ROWS; n++) row(Array(12).fill(""), { box: true });

  y -= 14;
  text(`${tr.total}: ${result.totalCartons} dfp`, MARGIN, y - 4, 9, bold);
  y -= 20;

  if (result.problems.length > 0) {
    if (y < MARGIN + 60) newPage(false);
    text(tr.problems, MARGIN, y, 9, bold, THEME.warn);
    y -= 13;
    for (const p of result.problems) {
      if (y < MARGIN + 20) {
        page = doc.addPage(PAGE);
        y = PAGE[1] - MARGIN - 12;
      }
      text(fit(regular, `\u2022 ${tr.problem(p)}`, 8, tableW), MARGIN + 4, y, 8);
      y -= 11;
    }
  }

  // Signature boxes at the bottom of the last page (team leader, planner); a new page if there is no room.
  if (y < MARGIN + 86) {
    page = doc.addPage(PAGE);
    page.drawRectangle({ x: 0, y: PAGE[1] - 7, width: PAGE[0], height: 7, color: THEME.brand });
    y = PAGE[1] - MARGIN;
  }
  {
    const w = 250;
    const top = MARGIN + 66;
    [tr.ppSignature, tr.ppSignaturePlanner].forEach((label, n) => {
      const x = MARGIN + n * (w + 14);
      page.drawRectangle({ x, y: top - 56, width: w, height: 56, borderColor: THEME.grid, borderWidth: 1 });
      page.drawRectangle({ x, y: top - 14, width: w, height: 14, color: THEME.brandSoft });
      text(fit(bold, label, 7, w - 8), x + 5, top - 10, 7, bold, THEME.brand);
    });
  }

  // Footer on every page: when the plan was made, from which file, page number.
  const footer = `${tr.createdAt} ${formatTimestamp(run.createdAt)} \u00b7 ${tr.source}: ${run.sourceLabel ?? "-"} (${tr.fileVersion} ${run.sourceVersion ? formatTimestamp(run.sourceVersion) : "-"})`;
  const pages = doc.getPages();
  pages.forEach((p, n) => {
    p.drawText(fit(regular, footer, 7, tableW - 80), { x: MARGIN, y: MARGIN - 14, size: 7, font: regular, color: rgb(0.4, 0.4, 0.4) });
    const num = tr.ppPage(n + 1, pages.length);
    p.drawText(num, { x: PAGE[0] - MARGIN - regular.widthOfTextAtSize(num, 7), y: MARGIN - 14, size: 7, font: regular, color: rgb(0.4, 0.4, 0.4) });
  });

  return doc.save();
}

/** The PlayPlan PDF straight from the engine's input (parsed sheets + settings + register ...): browser-safe, returns the bytes (make a Blob of them to download). */
export async function buildPlanPdf(input: PlanEngineInput): Promise<Uint8Array> {
  return planPdf(computePlanRun(input), input.lang ?? "sv");
}

/** Like buildPlanPdf, but refusals come back as { ok: false, status, error | errors } instead of exceptions. */
export async function tryPlanPdf(input: PlanEngineInput): Promise<EngineResult<Uint8Array>> {
  const run = attempt(() => computePlanRun(input));
  if (!run.ok) return run;
  return { ok: true, value: await planPdf(run.value, input.lang ?? "sv") };
}
