// Creates data/sample-orders.xlsx: a realistic stand-in for the factory's
// OneDrive order file until the real one exists. Run: npm run sample
import writeXlsxFile from "write-excel-file/node";

const customers = ["Butik Norr", "Grossist Syd", "Restaurang Öst", "Café Väst", "Livs Centrum"];

// [product, cartons per customer for Mon..Thu]; Fri..Sun are derived below
const products = [
  ["Hummus Classic 500 g", [[100, 50, 30, 0, 20], [80, 40, 0, 10, 20], [60, 0, 30, 0, 10], [120, 60, 20, 10, 30]]],
  ["Hummus Chili 250 g", [[40, 20, 0, 0, 10], [0, 20, 0, 0, 0], [30, 0, 0, 5, 10], [40, 20, 0, 0, 10]]],
  ["Falafel 1 kg", [[60, 80, 40, 10, 0], [50, 0, 40, 0, 20], [60, 80, 0, 10, 0], [70, 90, 40, 10, 20]]],
  ["Falafel Mini 400 g", [[20, 0, 0, 15, 10], [20, 30, 0, 0, 0], [0, 0, 0, 15, 10], [25, 30, 0, 0, 10]]],
  ["Tahinisås 300 ml", [[30, 20, 10, 0, 5], [0, 20, 10, 0, 0], [30, 0, 10, 0, 5], [30, 20, 10, 5, 5]]],
  ["Vitlökssås 300 ml", [[25, 25, 20, 5, 0], [25, 0, 20, 0, 10], [0, 25, 20, 5, 0], [30, 25, 20, 5, 10]]],
  ["Ompackning Oliver 1 kg", [[0, 40, 0, 0, 0], [10, 0, 0, 0, 0], [0, 40, 0, 0, 0], [10, 40, 0, 0, 0]]],
  ["Ompackning Pitabröd 6-pack", [[50, 0, 0, 20, 30], [0, 0, 0, 20, 0], [50, 0, 0, 0, 30], [50, 0, 0, 20, 30]]],
];

// A brand-new product appears on Thursday, to show the "pick a line" flow.
const newOnThursday = ["Hummus Pesto 250 g", [0, 15, 0, 0, 5]];

// Cartons the production manager has already reported (only Monday so far).
const producedMonday = { "Hummus Classic 500 g": 200, "Falafel 1 kg": 150 };

const days = ["Måndag", "Tisdag", "Onsdag", "Torsdag", "Fredag", "Lördag", "Söndag"];
// Weekend days: smaller orders (Fri = half of Monday, Sat/Sun = half of Tuesday/Wednesday).
for (const [, perDay] of products) {
  perDay.push(perDay[0].map((n) => Math.round(n / 2)), perDay[1].map((n) => Math.round(n / 2)), perDay[2].map((n) => Math.round(n / 2)));
}
const bold = (value) => ({ value, fontWeight: "bold" });
const num = (n) => (n === 0 ? null : n); // empty cell instead of 0, like a real sheet

const sheets = days.map((sheet, d) => {
  const rows = [[bold("Produkt"), ...customers.map(bold), bold("Producerat")]];
  for (const [name, perDay] of products) {
    rows.push([name, ...perDay[d].map(num), d === 0 ? (producedMonday[name] ?? null) : null]);
  }
  if (d === 3) rows.push([newOnThursday[0], ...newOnThursday[1].map(num), null]);
  return { sheet, data: rows, columns: [{ width: 28 }, ...customers.map(() => ({ width: 16 })), { width: 12 }] };
});

await writeXlsxFile(sheets).toFile("data/sample-orders.xlsx");
console.log("Wrote data/sample-orders.xlsx");
