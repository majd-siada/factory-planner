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

if (process.argv[1]?.endsWith("synth-workbook.mjs") && process.argv[2] && !["new", "learn"].includes(process.argv[3])) {
  const t0 = Date.now(), r = await makeWorkbook(process.argv[2], Number(process.argv[3] ?? 6), process.argv[4] ? { nameHeader: process.argv[4] } : {});
  console.log(`${r.file}: ${(r.size / 1048576).toFixed(2)} MB, ${r.products} products/sheet, ${r.customers} customer cols/day, 45 sheets, ${Date.now() - t0} ms`);
}

// ---------------------------------------------------------------------------------------------------------------
// "2026-2027" shape (made-up data): 103 sheets = 90 week sheets (517-552, 601-653 incl. week 53, 701) + template "Mall"
// + 12 helper sheets. Header on ROW 3, two "Artikelnr" columns, row 1 = day names + note, row 2 = customer codes.
export const NEW_WEEKS = [...Array.from({ length: 36 }, (_, i) => String(517 + i)), ...Array.from({ length: 53 }, (_, i) => String(601 + i)), "701"];
export const HELPERS = ["Kampanj 275g", "Plan långtid", "Fryst Fal plan+tahini+Granatäpp", "Söndags lista", "bemanning", "Personal aktivetet", "Truck kort.", "Fritös", "Köks diskmaskinerna", "Sop hantering", "Blad1", "Blad2"];

export function buildNewShape({ rows = 795, customers = 18, fill = 0.01, seed = 11, weeks = NEW_WEEKS } = {}) {
  const r = rng(seed), bold = (v) => ({ value: v, fontWeight: "bold" });
  const header = ["Artikelnr", "Artikelnr", "Artikel", "Pall"];
  const day1 = [], codes = [];
  DAYS.forEach((d, di) => {
    header.push("Ordersum.", di === 0 ? "Saldo Fredag" : "Saldo", di === 0 ? "Inv. Jeeves" : "Inv.", `Plan ${d}`);
    for (let c = 0; c < customers; c++) header.push(`Kund ${c + 1}`);
  });
  header.push("Order", "Order total", "Pris", "Summa");
  const top = new Array(header.length).fill(null), second = new Array(header.length).fill(null);
  DAYS.forEach((d, di) => { const pc = header.findIndex((h, i) => h === `Plan ${d}`); top[pc] = ["Måndag", "Tisdag", "Onsdag", "Torsdag", "Fredag"][di]; for (let c = 0; c < customers; c++) second[pc + 1 + c] = `K${String(c + 1).padStart(3, "0")}`; });
  top[1] = "OBS Finland och Norge levereras separat";
  const make = (name, productsN) => {
    const data = [top, second, header.map(bold)];
    for (let p = 0; p < productsN; p++) {
      const id = 920000 + p, nm = `${FAMILY[p % FAMILY.length]} ${FLAVOUR[p % FLAVOUR.length]} ${PACK[p % PACK.length]} ${Math.floor(p / 84)}`;
      const row = [id, `A-${id}`, nm, 144];
      let total = 0;
      DAYS.forEach((_, di) => {
        let sum = 0; const cust = [];
        for (let c = 0; c < customers; c++) { const q = r() < fill * 4 ? Math.round(r() * 96) : 0; sum += q; cust.push(q || null); }
        total += sum;
        row.push(sum || null, null, di === 0 && r() < 0.6 ? Math.round(r() * 800) : null, r() < 0.4 ? Math.round(r() * 500) : null, ...cust);
      });
      row.push(total || null, total || null, Math.round((10 + r() * 90) * 100) / 100, null);
      data.push(row);
    }
    return { sheet: name, data };
  };
  const sheets = weeks.map((w) => make(w, rows));
  sheets.push(make("Mall", 40));
  for (const h of HELPERS) sheets.push({ sheet: h, data: [["Rubrik", "Vecka 653", "Artikelnr"], ...Array.from({ length: 25 }, (_, k) => [`Rad ${k}`, Math.round(r() * 100), 920000 + k])] });
  return sheets;
}

export async function makeNewShapeWorkbook(file, opts = {}) {
  await writeXlsxFile(buildNewShape(opts)).toFile(file);
  return { file, size: statSync(file).size };
}
if (process.argv[1]?.endsWith("synth-workbook.mjs") && process.argv[2] && process.argv[3] === "new") {
  const t0 = Date.now(), r = await makeNewShapeWorkbook(process.argv[2], { rows: Number(process.argv[4] ?? 795), fill: Number(process.argv[5] ?? 0.05) });
  console.log(`${r.file}: ${(r.size / 1048576).toFixed(2)} MB, 103 sheets, ${Date.now() - t0} ms`);
}

// ---------------------------------------------------------------------------------------------------------------
// "Learn from history" shape (made-up): 104 consecutive week sheets ending 2027-W01 (503-552, 601-653 incl. week 53, 701),
// header row 3 with two "Artikelnr", helper/template sheets, and the special products named in LEARN_TRUTH.
export const LEARN_WEEKS = [...Array.from({ length: 50 }, (_, i) => String(503 + i)), ...Array.from({ length: 53 }, (_, i) => String(601 + i)), "701"];
export const LEARN_TRUTH = {
  gone: "Hummus Gone 275gx6", // produced until week index 50 of 104, then removed from the sheets => inactive at the end
  back: "Falafel Back 2kgx2", // absent in the middle (weeks 30..99), reappears in the last 4 weeks => active again
  fresh: "Hummus Fresh New 275gx6", // first seen in the last 3 weeks => new
  hinkar: "Hinkar Bucket 5kg", // line 5
  thin: ["Tzatziki Thin One 500gx4", "Tzatziki Thin Two 500gx4"], // only 2 production events => reliable=false
  pallet: { "Hummus Alfa 275gx6": 144, "Hummus Beta 500gx4": 162, "Falafel Gamma 2kgx2": 100, "Sås Delta 1kgx2": 120 }, // known usual multiples
};
export function buildLearnShape({ weeks = LEARN_WEEKS, customers = 6, seed = 5, ballast = 0 } = {}) {
  const r = rng(seed), bold = (v) => ({ value: v, fontWeight: "bold" });
  const header = ["Artikelnr", "Artikelnr", "Artikel"];
  DAYS.forEach((d, di) => { header.push("Ordersum.", di === 0 ? "Saldo Fredag" : "Saldo", di === 0 ? "Inv. Jeeves" : "Inv.", `Plan ${d}`); for (let c = 0; c < customers; c++) header.push(`Kund ${c + 1}`); });
  header.push("Order", "Order total", "Pris", "Summa");
  const top = new Array(header.length).fill(null), second = new Array(header.length).fill(null);
  top[1] = "OBS Finland och Norge levereras separat";
  // product spec: name, id, pallet size, production weekdays (0=Mon), pallets per production day (min,max), weeks it exists
  const N = weeks.length;
  const mk = (name, id, pallet, days, pal, from, to, gaps = []) => ({ name, id, pallet, days, pal, from, to, gaps });
  const prods = [
    mk("Hummus Alfa 275gx6", 930001, 144, [0, 2], [2, 6], 0, N), mk("Hummus Beta 500gx4", 930002, 162, [1, 3], [2, 5], 0, N), mk("Falafel Gamma 2kgx2", 930003, 100, [0, 3], [3, 8], 0, N), mk("Sås Delta 1kgx2", 930004, 120, [2], [2, 4], 0, N),
    mk(LEARN_TRUTH.gone, 930010, 144, [0, 1], [2, 4], 0, 50), mk(LEARN_TRUTH.back, 930011, 100, [1], [2, 4], 0, N, [[30, 100]]), mk(LEARN_TRUTH.fresh, 930012, 144, [0], [2, 3], LEARN_WEEKS.length - 3, N),
    mk(LEARN_TRUTH.hinkar, 930020, 50, [3], [1, 3], 0, N), mk(LEARN_TRUTH.thin[0], 930030, 144, [4], [1, 1], 0, N), mk(LEARN_TRUTH.thin[1], 930031, 144, [4], [1, 1], 0, N),
  ];
  const PALS = [96, 120, 144, 162];
  for (let b = 0; b < ballast; b++) prods.push(mk(`${FAMILY[b % FAMILY.length]} Fill ${FLAVOUR[b % FLAVOUR.length]} ${PACK[b % PACK.length]} ${b}`, 931000 + b, PALS[b % 4], [b % 5, (b + 2) % 5], [1, 3], 0, N));
  // two-shift line: the big Falafel product doubles on some Mondays (2-shift days)
  const sheets = weeks.map((w, wi) => {
    const rows = [top, second, header.map(bold)];
    for (const p of prods) {
      if (wi < p.from || wi >= p.to || p.gaps.some(([a, b]) => wi >= a && wi < b)) continue;
      const thin = LEARN_TRUTH.thin.includes(p.name);
      if (thin && wi !== 20 && wi !== 70) { /* present on the sheet but never produced */ }
      const row = [p.id, `A-${p.id}`, p.name]; let total = 0;
      DAYS.forEach((_, di) => {
        let produced = null, ord = 0;
        const producesToday = thin ? (wi === 20 || wi === 70) && di === 4 : p.days.includes(di) && r() < 0.85;
        if (producesToday) { const k = p.pal[0] + Math.floor(r() * (p.pal[1] - p.pal[0] + 1)); const dbl = p.name.startsWith("Falafel Gamma") && di === 0 && wi % 3 === 0 ? 2 : 1; produced = k * dbl * p.pallet; ord = produced; }
        else if (r() < 0.3) ord = Math.round(r() * 40);
        total += ord; const cust = []; let left = ord; for (let c = 0; c < customers; c++) { const q = c === customers - 1 ? left : Math.round(left * r() * 0.5); left -= q; cust.push(q || null); }
        row.push(ord || null, null, di === 0 && wi % 4 === 0 ? Math.round(r() * 300) : null, produced, ...cust);
      });
      row.push(total || null, total || null, Math.round((10 + r() * 90) * 100) / 100, null);
      rows.push(row);
    }
    return { sheet: w, data: rows };
  });
  const tpl = { sheet: "Mall", data: [top, second, header.map(bold), [930001, "A-930001", "Hummus Alfa 275gx6"]] };
  return [...sheets, tpl, ...HELPERS.map((h) => ({ sheet: h, data: [["Rubrik", "Vecka 653", "Artikelnr"], ...Array.from({ length: 12 }, (_, k) => [`Rad ${k}`, Math.round(r() * 100), 930000 + k])] }))];
}
export async function makeLearnWorkbook(file, opts = {}) {
  await writeXlsxFile(buildLearnShape(opts)).toFile(file);
  return { file, size: statSync(file).size };
}
if (process.argv[1]?.endsWith("synth-workbook.mjs") && process.argv[2] && process.argv[3] === "learn") {
  const t0 = Date.now(), r = await makeLearnWorkbook(process.argv[2], { ballast: Number(process.argv[4] ?? 0) });
  console.log(`${r.file}: ${(r.size / 1048576).toFixed(2)} MB, learn shape, ${Date.now() - t0} ms`);
}
