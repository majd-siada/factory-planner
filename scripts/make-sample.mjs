// Creates data/sample-orders.xlsx in the same layout as the factory's real
// order file (one sheet per week, days as column blocks), with made-up
// products, customers and numbers. Run: npm run sample
import writeXlsxFile from "write-excel-file/node";

const products = [
  // [article no, name, start stock, typical cartons per order]
  ["100101", "Hummus Original 275gx6", 1400, 300],
  ["100102", "Hummus Hot and Spicy 150gx6", 180, 60],
  ["100103", "Hummus Soltorkad Tomat 275gx6", 230, 80],
  ["100104", "Aubergineröra 150gx6", 40, 20],
  ["100105", "Hummus Original 2,5kg", 120, 50],
  ["100201", "Falafel Original 200gx6", 200, 70],
  ["100202", "Falafel Fryst 2kgx2", 0, 110],
  ["100203", "Vegoburgare Fryst 18x90g", 60, 40],
  ["100301", "Vitlök Pressad Färsk 1kgx2", 300, 60],
  ["100302", "Tahinisås 1kgx6", 50, 25],
  ["100401", "Ompackning Oliver 1kg", 20, 30],
];

const days = [
  ["MÅN", "Måndag", ["Kund Norge A", "Kund Norge B", "Grossist Syd"]],
  ["Tis", "Tisdag", ["Kund Finland", "Butik Norr"]],
  ["Ons", "ONSDAG", ["Butikskedja A", "Restaurang Öst", "Kund Finland"]],
  ["TOR", "Torsdag", ["Grossist Väst", "Butikskedja B"]],
  ["FRE", "Fredag", ["Grossist Syd", "Café Väst", "Butik Norr"]],
];

// Small deterministic random generator, so the file is the same every time.
let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

function weekSheet(name, plannedDays) {
  const bold = (value) => ({ value, fontWeight: "bold" });
  const row1 = Array(10).fill(null);
  const header = ["Artikelnr", "Artikel", null, null, null, null, null, null, null];
  // Column layout per day, exactly like the real file:
  //   Monday:    Ordersum. | Saldo Fredag | Inv. Jeeves | Plan MÅN | customers...
  //   other days: Ordersum. | Saldo | Inv. | Plan <day> | customers...
  days.forEach(([short, long, customers], i) => {
    row1.push(...(i === 0 ? [null, null] : [null, null, null]), long, ...customers.slice(1).map(() => null));
    header.push(
      "Ordersum.",
      i === 0 ? "Saldo Fredag" : "Saldo",
      i === 0 ? "Inv. Jeeves" : "Inv.",
      `Plan ${short}`,
      ...customers,
    );
  });
  header.push("Ordersum.", "Saldo", "Inv. FRE", "Plan Lör", "Order");

  const rows = products.map(([id, product, start, typical]) => {
    const row = [Number(id), product, null, null, null, null, null, null, null];
    let saldo = start;
    let prevOrders = 0;
    let weekOrders = 0;
    days.forEach(([, , customers], d) => {
      const orders = customers.map(() => (rand() < 0.45 ? Math.round((typical * (0.5 + rand())) / 6) * 6 : null));
      const sum = orders.reduce((s, n) => s + (n ?? 0), 0);
      // The planner has already filled in "Plan" for the first days of the week.
      const plan = d < plannedDays ? Math.max(0, Math.ceil((sum - saldo + typical / 2) / 6) * 6) : null;
      row.push(prevOrders, d === 0 ? start : saldo, d === 0 ? start : null, plan, ...orders);
      saldo = saldo + (plan ?? 0) - sum;
      prevOrders = sum;
      weekOrders += sum;
    });
    row.push(prevOrders, saldo, null, null, weekOrders);
    return row;
  });

  return {
    sheet: name,
    data: [row1, [], [], header.map((h) => (h ? bold(h) : null)), ...rows],
    columns: [{ width: 10 }, { width: 32 }, ...header.slice(2).map(() => ({ width: 13 }))],
  };
}

// Sheet names like the real file: last digit of the year + week number.
const sheets = [weekSheet("651", 5), weekSheet("652", 2), weekSheet("701", 0)];
await writeXlsxFile(sheets).toFile("data/sample-orders.xlsx");
console.log("Wrote data/sample-orders.xlsx with sheets", sheets.map((s) => s.sheet).join(", "));
