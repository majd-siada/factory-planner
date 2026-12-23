// Why does the sum of a day block's customer columns differ from the sheet's own "Ordersum." cell? Aggregate counts only (no names, no values of the file).
import { parseWeekSheet, type Cell } from "@/lib/planning";

const num = (v: Cell): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^-?\d+([.,]\d+)?$/.test(v.trim())) return Number(v.trim().replace(",", "."));
  return null;
};
const isText = (v: Cell) => typeof v === "string" && v.trim() !== "" && num(v) === null;

export function diagnoseOrdersum(sheets: { name: string; rows: Cell[][] }[]): Record<string, number> {
  const c: Record<string, number> = {};
  const add = (k: string, n = 1) => void (c[k] = (c[k] ?? 0) + n);
  for (const sheet of sheets) {
    const parsed = parseWeekSheet(sheet.name, sheet.rows);
    if (!parsed.blocks || parsed.headerIndex === undefined) continue;
    add("sheets");
    const lastBlockEnd = Math.max(...parsed.blocks.flatMap((b) => b.customerCols), 0);
    const idRows = sheet.rows.slice(parsed.headerIndex + 1).filter((r) => r.some((x) => x !== null && x !== undefined && String(x).trim() !== ""));
    for (const b of parsed.blocks) {
      add(`block weekday ${b.day}`);
      if (b.ordersumCol === -1) {
        add("blocks without an Ordersum column");
        continue;
      }
      add(`customer columns in block: ${Math.min(b.customerCols.length, 30)}${b.customerCols.length > 30 ? "+" : ""}`);
      for (const row of idRows) {
        const os = num(row[b.ordersumCol]);
        if (os === null) {
          if (row[b.ordersumCol] !== null && row[b.ordersumCol] !== undefined && String(row[b.ordersumCol]).trim() !== "") add("Ordersum cell not a number");
          else add("Ordersum cell blank");
          continue;
        }
        let parsedSum = 0;
        let texts = 0;
        for (const col of b.customerCols) {
          const v = num(row[col]);
          if (v !== null) parsedSum += v;
          else if (isText(row[col])) texts++;
        }
        if (texts > 0) add("cells with a text value in a customer column");
        add("cells compared");
        const diff = Math.round((os - parsedSum) * 100) / 100;
        if (Math.abs(diff) <= 0.5) {
          add("A equal");
          continue;
        }
        if (diff > 0) {
          add("C parsed < Ordersum");
          add(`C missing cartons`, diff);
          // is the missing amount one single cell elsewhere in the row?
          const where = row.findIndex((x, col) => !b.customerCols.includes(col) && col !== b.ordersumCol && num(x) === diff && diff !== 0);
          if (where === -1) add("C5 not equal to any single other cell");
          else if (where < b.ordersumCol) add("C3 equals a cell LEFT of the block");
          else if (where < b.planCol) add("C1 equals a cell between Ordersum and Plan (Saldo / Inv.)");
          else if (b.customerCols.length > 0 && where > b.customerCols[b.customerCols.length - 1] && where <= lastBlockEnd) add("C4 equals a cell in a LATER block");
          else if (where > lastBlockEnd) add("C2 equals a cell RIGHT of the last block (trailing columns)");
          else add("C6 equals a cell inside the same block range (a customer column parsed as 0)");
          if (texts > 0) add("C with a text value in the block");
        } else {
          add("D parsed > Ordersum");
          add("D extra cartons", -diff);
          if (os === 0) add("D1 Ordersum is 0");
          else if (b.customerCols.some((col) => num(row[col]) === -diff)) add("D2 one customer column equals the excess (excluded from Ordersum)");
          else add("D3 other");
        }
      }
    }
  }
  return c;
}
