// A synthetic workbook for the learning tests: made-up products, generated in memory (never a real file, never committed data).
// 105 week sheets from 2025 week 2 to 2027 week 1 (incl. ISO week 53 of 2026 = sheet 653 and the 653 -> 701 boundary), a template and helper sheets.
import { addDays } from "@/lib/dates";
import { weekSheetNames, type Cell } from "@/lib/planning";

export const START_MONDAY = "2025-01-06"; // 2025 week 2
export const WEEKS = 105; // .. 2027-01-04 = week 1 of 2027
export const NOW = new Date("2026-12-22T09:00:00Z");
export const DAYS = ["MÅN", "TIS", "ONS", "TOR", "FRE"];
export const HEADER: Cell[] = ["Artikelnr", "Artikelnr", "Artikel", "Ordersum.", "Saldo Fredag", "Inv. Jeeves", ...DAYS.flatMap((d, i) => [...(i > 0 ? ["Ordersum."] : []), `Plan ${d}`, `K-${d}`])];

export interface SynthProduct {
  id: number;
  name: string;
  /** (week index 0.., weekday 1..5) -> { plan, orders }; missing = zeros. */
  at: (w: number, wd: number) => { plan?: number; orders?: number };
  /** Stock counted in the first week (Inv. Jeeves); default 500. */
  opening?: number;
}

export function sheetsFor(products: SynthProduct[], opts: { weeks?: number; helpers?: boolean } = {}): { name: string; rows: Cell[][] }[] {
  const weeks = opts.weeks ?? WEEKS;
  const sheets: { name: string; rows: Cell[][] }[] = [];
  for (let w = 0; w < weeks; w++) {
    const monday = addDays(START_MONDAY, 7 * w);
    const rows: Cell[][] = [["", "", "", "", "", "", "Måndag (anm.)"], ["", "", "", "", "", "", "", "C1"], HEADER];
    for (const p of products) {
      const row: Cell[] = [p.id, `A-${p.id}`, p.name, 0, 0, w === 0 ? (p.opening ?? 500) : null];
      for (let wd = 1; wd <= 5; wd++) {
        const f = p.at(w, wd);
        if (wd > 1) row.push(0);
        row.push(f.plan ?? 0, f.orders ?? 0);
      }
      rows.push(row);
    }
    sheets.push({ name: weekSheetNames(monday)[0], rows });
  }
  if (opts.helpers !== false) {
    sheets.push({ name: "Mall", rows: [["", "", "", "", "", "", "Måndag"], [], HEADER, [0, "A-0", "Mall produkt", 0, 0, null, 0, 0]] });
    for (const n of ["Kampanj 275g", "Plan långtid", "bemanning", "Blad1", "Söndags lista"]) sheets.push({ name: n, rows: [["Kampanj", "Pris"], ["Hummus", 12]] });
  }
  return sheets;
}

const ORD = 100;
/** The made-up products. Pallet sizes: Alfa 144, Beta 60. Line 1 days: Monday 11-12 pallets (Alfa 10/11 + Toum 1), Wednesday 20-21 (a two-shift day). */
export const PRODUCTS: SynthProduct[] = [
  { id: 1, name: "Hummus Alfa 275gx6", at: (w, wd) => ({ orders: ORD, plan: wd === 1 ? (w % 2 ? 1584 : 1440) : wd === 3 ? (w % 2 ? 3024 : 2880) : 0 }) },
  { id: 2, name: "Falafel Beta 2kgx2", at: (_w, wd) => ({ orders: ORD, plan: wd === 2 ? 600 : 0 }) },
  { id: 3, name: "Hinkar 2,5 kg", at: (_w, wd) => ({ orders: 20, plan: wd === 4 ? 100 : 0 }) },
  { id: 4, name: "Vitlök Pressad 1kg", at: () => ({ orders: 10 }) },
  { id: 5, name: "Toum 250g", at: (_w, wd) => ({ orders: 30, plan: wd === 1 ? 120 : 0 }) },
  { id: 6, name: "Hummus Gamma 500gx4", at: (w) => ({ orders: w < 40 ? 50 : 0 }) }, // stops after week 40
  { id: 7, name: "Hummus Delta 200gx6", at: (w) => ({ orders: w < 30 || w >= 80 ? 40 : 0 }) }, // gap, then reappears
  { id: 8, name: "Hummus Nyhet 150gx6", at: (w) => ({ orders: w >= WEEKS - 3 ? 25 : 0 }) }, // new in the last 3 weeks
  { id: 9, name: "Hummus Sällan 150gx6", at: (w, wd) => ({ orders: 5, plan: (w === 10 || w === 50) && wd === 1 ? 36 : 0 }) }, // only two productions
];
