// QA: generator for a SYNTHETIC order workbook shaped like the real one (made-up products, customers and numbers).
// Never commit its output. Usage: node tests/e2e/synth-workbook.mjs <out.xlsx> [targetMB=6]
import { statSync } from "node:fs";
import writeXlsxFile from "write-excel-file/node";

const DAYS = ["MÅN", "TIS", "ONS", "TOR", "FRE"];
const FAMILY = ["Hummus", "Falafel", "Tzatziki", "Baba", "Taboule", "Dip"];
const FLAVOUR = ["Alfa", "Beta", "Gamma", "Delta", "Sigma", "Omega", "Kappa", "Theta", "Lambda", "Zeta", "Iota", "Rho", "Tau", "Psi"];
const PACK = ["275gx6", "2kgx2", "500gx4", "1kgx2", "200gx8"];

function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); }

/** Week sheet names "601".."652"-style: 41 consecutive weeks; plus extra non-week sheets. */
export function weekNames(weeks) { return Array.from({ length: weeks }, (_, i) => String(612 + i)); }

export function buildSheets({ nameHeader = "Artikel", weeks = 41, extraSheets = 4, products = 56, customers = 12, seed = 7 } = {}) {
  const r = rng(seed), bold = (v) => ({ value: v, fontWeight: "bold" });
  const header = ["Artikelnr", nameHeader, "Inv. Jeeves"];
  DAYS.forEach((d) => { header.push("Ordersum.", "Saldo", "Inv.", `Plan ${d}`); for (let c = 0; c < customers; c++) header.push(`Kund ${c + 1} Made-up AB`); });
  header.push("Order", "Order total", "Pris", "Summa");
  const sheets = weekNames(weeks).map((name, w) => {
    const rows = [[], [], [], header.map(bold)];
    for (let p = 0; p < products; p++) {
      const id = 910000 + p, nm = `${FAMILY[p % FAMILY.length]} ${FLAVOUR[p % FLAVOUR.length]} ${PACK[p % PACK.length]}`;
      const row = [id, nm + (p >= FAMILY.length * FLAVOUR.length ? ` ${p}` : ""), Math.round(r() * 900)];
      let total = 0;
      DAYS.forEach(() => {
        let sum = 0; const cust = [];
        for (let c = 0; c < customers; c++) { const q = r() < 0.8 ? Math.round(r() * 1e5) / 100 : 0; sum += q; cust.push(q || null); }
        total += sum;
        row.push(sum, Math.round(r() * 300) - 100, Math.round(r() * 500), r() < 0.5 ? Math.round(r() * 600) : null, ...cust);
      });
      const price = Math.round((10 + r() * 90) * 100) / 100;
      row.push(total, total, price, Math.round(total * price * 100) / 100);
      rows.push(row);
    }
    return { sheet: name, data: rows };
  });
  for (let i = 0; i < extraSheets; i++) sheets.push({ sheet: ["Sammanfattning", "Priser", "Kunder", "Anteckningar"][i] ?? `Info ${i}`, data: [["Rubrik", "Värde"], ...Array.from({ length: 30 }, (_, k) => [`Rad ${k}`, Math.round(r() * 1000)])] });
  return sheets;
}

/** Writes a workbook; grows the number of customer columns until the file reaches ~targetBytes. */
export async function makeWorkbook(file, targetMB = 6, extra = {}) {
  const target = targetMB * 1024 * 1024;
  let products = Math.round(targetMB * 25), size = 0; const customers = 40;
  for (let i = 0; i < 6; i++) {
    await writeXlsxFile(buildSheets({ customers, products, ...extra })).toFile(file);
    size = statSync(file).size;
    if (Math.abs(size - target) / target < 0.08) break;
    products = Math.max(10, Math.round((products * target) / size));
  }
  return { file, size, customers, products };
}

if (process.argv[1] && process.argv[1].endsWith("synth-workbook.mjs") && process.argv[2]) {
  const t0 = Date.now(), r = await makeWorkbook(process.argv[2], Number(process.argv[3] ?? 6), process.argv[4] ? { nameHeader: process.argv[4] } : {});
  console.log(`${r.file}: ${(r.size / 1048576).toFixed(2)} MB, ${r.products} products/sheet, ${r.customers} customer cols/day, 45 sheets, ${Date.now() - t0} ms`);
}
