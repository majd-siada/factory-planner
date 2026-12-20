// Where the order workbook comes from. The app only depends on this interface,
// so the OneDrive (Microsoft Graph) version can replace the local file later
// without touching the planning code.
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import readXlsxFile from "read-excel-file/node";
import type { Cell } from "./planning";

export interface Workbook {
  sheets: { name: string; rows: Cell[][] }[];
  /** Human-readable identity of the file version, e.g. its last-modified time. */
  version: string;
  /** Where it was read from, shown in the plan footer. */
  label: string;
}

export interface OrderSource {
  read(): Promise<Workbook>;
}

/** Parses .xlsx bytes. Shared by every source. */
export async function parseWorkbook(bytes: Buffer): Promise<Workbook["sheets"]> {
  const sheets = await readXlsxFile(bytes);
  return sheets.map((s) => ({ name: s.sheet, rows: s.data as Cell[][] }));
}

/** Reads the workbook from a file on disk (used until the real OneDrive file exists). */
export class LocalFileSource implements OrderSource {
  constructor(private filePath: string) {}

  async read(): Promise<Workbook> {
    const [bytes, info] = await Promise.all([readFile(this.filePath), stat(this.filePath)]);
    return {
      sheets: await parseWorkbook(bytes),
      version: info.mtime.toISOString(),
      label: path.basename(this.filePath),
    };
  }
}

// Later: export class GraphSource implements OrderSource { ... }
// It downloads the same .xlsx through Microsoft Graph
// (GET /drives/{drive-id}/items/{item-id}/content) and calls parseWorkbook().

export function getOrderSource(): OrderSource {
  return new LocalFileSource(process.env.ORDERS_FILE ?? path.join(process.cwd(), "data", "sample-orders.xlsx"));
}
