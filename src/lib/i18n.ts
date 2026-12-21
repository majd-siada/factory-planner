// Swedish and English texts. A plain dictionary is enough for two languages
// and a handful of screens; no translation library needed.
import type { Problem } from "./planning";

export type Lang = "sv" | "en";
export const LANGS: Lang[] = ["sv", "en"];
export const isLang = (v: unknown): v is Lang => v === "sv" || v === "en";

const SV_DAYS: Record<number, string> = { 1: "MÅN", 2: "Tis", 3: "Ons", 4: "TOR", 5: "FRE", 6: "Lör", 0: "Sön" };

const sv = {
  appName: "Produktionsplan",
  navPlan: "Plan",
  navProducts: "Produkter & linjer",
  navSettings: "Inställningar",
  navDashboard: "Lageröversikt",
  dashTitle: "Lageröversikt",
  dashAsOf: "Per",
  dashStubNote: "Visar exempeldata (DASHBOARD_STUB=1).",
  dashLoadFailed: "Lageröversikten kunde inte laddas",
  dOnHand: "I lager",
  dAvailable: "Tillgängligt",
  dReserved: "Reserverat",
  dSafety: "Säkerhetslager",
  dReserve: "Strategisk reserv",
  dForecast: "Prognos efterfrågan",
  dPlanned: "Planerad produktion",
  dInProgress: "Pågående produktion",
  dIncoming: "Inkommande",
  dTarget: "Mållager",
  dBelowTarget: "Under mållager",
  dExcess: "Överskott",
  dNoneBelow: "Inga produkter under mållager.",
  dNoneExcess: "Inget överskott.",
  dProjection: "Lagerprognos framåt",
  dProjectionDesc: (n: number) => `Beräknat lager per dag de närmaste ${n} dagarna, med mållager som streckad linje.`,
  dProjected: "Beräknat lager",
  dDate: "Datum",
  dWhy: "Varför?",
  dWhyFor: "Förklaring för",
  dClose: "Stäng",
  dAssumed: "antaget, bekräfta",
  dAssumedHelp: "Standardvärde från historiken. Bekräfta eller ändra under Inställningar.",
  dAllProducts: "Alla produkter",
  dStatus: "Status",
  dStatusNames: { ok: "OK", reorder: "Under mål", excess: "Överskott", shortage: "Brist" } as Record<string, string>,
  dParamNames: { safety: "säkerhetslager", reserve: "reserv", minLevel: "minnivå", maxLevel: "maxnivå", batchSize: "batchstorlek", leadTimeDays: "ledtid", capacity: "kapacitet", coverageDays: "täckningsdagar" } as Record<string, string>,
  colWhy: "Förklaring",
  planFor: "Produktionsplan för",
  week: "vecka",
  createNow: "Skapa plan nu",
  downloadPdf: "Ladda ner PDF",
  noPlanYet: "Ingen plan har skapats ännu. Tryck på \u201dSkapa plan nu\u201d.",
  lastRun: "Senast skapad",
  manual: "manuellt",
  scheduled: "automatiskt",
  source: "Källa",
  fileVersion: "filversion",
  runFailed: "Planen kunde inte skapas",
  line: "Linje",
  lineNames: { 1: "Hummus", 2: "Falafel", 3: "Såser", 4: "Ompackning" } as Record<number, string>,
  product: "Produkt",
  cartons: "Kartonger",
  colStock: "Lager",
  colOrders: "Order",
  colAhead: "Order framåt",
  colSuggested: "Förslag",
  colPlanner: "Planerat i filen",
  colSpec: "Spec",
  colAllergen: "Allergen",
  colBrand: "Brand",
  colMarking: "Märkning",
  colUnit: "Enhet",
  colKgPerCarton: "kg per dfp",
  colQuantity: "Antal på PlayPlan",
  autoGuess: "Från namnet",
  registerSaveHint: "Ändringar sparas när du trycker Spara. Grå text är förslag från produktnamnet.",
  registerTitle: "Produktregister (linje, allergener, varumärke ...)",
  registerLocalNote: "I testversionen sparas registret bara i den här webbläsaren. Tryck \u201dSkapa plan\u201d igen efter ändringar. Exportera registret som fil för att flytta det till en annan dator.",
  exportRegister: "Exportera register (.json)",
  importRegister: "Importera register",
  importFailed: "Filen kunde inte läsas som ett produktregister.",
  quantityBasis: "Antal på PlayPlan",
  basisOptions: { suggestion: "Förslag (order minus lager)", orders: "Bara dagens order" } as Record<string, string>,
  ppDate: "Produktions datum:",
  ppSignature: "Signatur-Team Ledare",
  ppCols: ["Art nr", "Ordning nr", "Artikel Beskrivning", "Linje", "Spec", "Antal dfp/pall", "Allergen", "Brand", "Märkning", "Rengöring (Full/Sköljning)", "Uppstart Omställnings Kontroller", "Kommentarer"],
  ppLineNames: { 1: "Hummus", 2: "Falafel", 3: "Sås", 4: "Ompack" } as Record<number, string>,
  ppFreeRows: "Testkörningar / övrigt",
  ppPage: (n: number, of: number) => `Sida ${n} av ${of}`,
  ruleExplain: (days: number) => `Förslag = order samma dag + order ${days} dag(ar) framåt - förväntat lager.`,
  lookahead: "Täck även order för",
  lookaheadOption: (n: number) => (n === 0 ? "Bara samma dag" : `${n} dag${n > 1 ? "ar" : ""} framåt`),
  total: "Totalt",
  nothingOnLine: "Inget att producera",
  problems: "Problem i filen",
  noProblems: "Inga problem hittades i filen.",
  productsIntro: "Fyll i linje, spec, allergener, varumärke och märkning för varje produkt. Det skrivs ut på PlayPlan. Nya produkter är markerade.",
  productsEmpty: "Inga produkter ännu. Skapa en plan först så läses produkterna från filen.",
  notAssigned: "Ingen linje",
  isNew: "Ny",
  save: "Spara",
  saved: "Sparat.",
  savedAndReplanned: "Sparat och planen har skapats om.",
  runTime: "Daglig körtid (svensk tid)",
  autoRun: "Skapa planen automatiskt varje dag",
  autoRunHelp: "Varje körning skapar planen för nästa dag.",
  language: "Språk",
  orderFile: "Orderfil",
  orderFileHelp: "Just nu läses en lokal exempelfil. Kopplingen till OneDrive läggs till när företagets Microsoft 365-konto finns.",
  invalidTime: "Ange tid som TT:MM, t.ex. 15:00.",
  createdAt: "Skapad",
  trialTitle: "Testversion",
  trialIntro: "Ladda upp orderfilen (Excel) och välj vilken dag planen gäller. Filen sparas inte.",
  trialLinesNote: "Om ingen linje är vald i produktregistret väljs den utifrån produktnamnet (hummus/röror \u2192 1, falafel/burgare \u2192 2, såser/pressad vitlök \u2192 3, ompackning \u2192 4). Produkter som inte känns igen visas som problem.",
  orDate: "Eller ett datum",
  orderFileLabel: "Orderfil (.xlsx)",
  planDay: "Plan för",
  weekdays: { 1: "Måndag", 2: "Tisdag", 3: "Onsdag", 4: "Torsdag", 5: "Fredag", 6: "Lördag", 0: "Söndag" } as Record<number, string>,
  nextWorkingDayOption: "I morgon",
  createPlan: "Skapa plan",
  working: "Arbetar\u2026",
  uploadErrors: {
    no_file: "Välj en Excel-fil först.",
    too_large: "Filen är för stor (max 4 MB).",
    not_xlsx: "Filen måste vara en Excel-fil (.xlsx).",
    unreadable: "Filen kunde inte läsas. Är det en giltig .xlsx-fil?",
  } as Record<string, string>,
  problem: (p: Problem): string => {
    switch (p.kind) {
      case "sheet_missing": return `Fliken \u201d${p.sheet}\u201d (år + vecka) saknas i filen.`;
      case "header_missing": return `Fliken \u201d${p.sheet}\u201d saknar kolumnen \u201d${p.column}\u201d.`;
      case "day_missing": return `Fliken \u201d${p.sheet}\u201d har ingen kolumn \u201dPlan ${SV_DAYS[p.day]}\u201d.`;
      case "invalid_number": return `Rad ${p.row}, ${p.product}, kolumn \u201d${p.column}\u201d: \u201d${p.value}\u201d är inte ett giltigt antal kartonger (räknas som 0).`;
      case "unknown_product": return `${p.product}: ingen linje vald. Välj linje under Produkter & linjer.`;
      case "columns_dropped": return `Blad ${p.sheet}: kolumnerna ${p.columns.map((c) => `\u201d${c}\u201d`).join(", ")} efter \u201d${p.after}\u201d lästes inte som kunder. Kontrollera orderfilen.`;
    }
  },
};

type Dict = typeof sv;

const en: Dict = {
  appName: "Production plan",
  navPlan: "Plan",
  navProducts: "Products & lines",
  navSettings: "Settings",
  navDashboard: "Stock overview",
  dashTitle: "Stock overview",
  dashAsOf: "As of",
  dashStubNote: "Showing sample data (DASHBOARD_STUB=1).",
  dashLoadFailed: "The stock overview could not be loaded",
  dOnHand: "On hand",
  dAvailable: "Available",
  dReserved: "Reserved",
  dSafety: "Safety stock",
  dReserve: "Strategic reserve",
  dForecast: "Forecast demand",
  dPlanned: "Planned production",
  dInProgress: "In progress",
  dIncoming: "Incoming",
  dTarget: "Target stock",
  dBelowTarget: "Below target",
  dExcess: "Excess stock",
  dNoneBelow: "No products below target.",
  dNoneExcess: "No excess stock.",
  dProjection: "Stock projection",
  dProjectionDesc: (n: number) => `Projected stock per day for the next ${n} days, with target stock as a dashed line.`,
  dProjected: "Projected stock",
  dDate: "Date",
  dWhy: "Why?",
  dWhyFor: "Explanation for",
  dClose: "Close",
  dAssumed: "assumed, confirm",
  dAssumedHelp: "Default value derived from history. Confirm or change it under Settings.",
  dAllProducts: "All products",
  dStatus: "Status",
  dStatusNames: { ok: "OK", reorder: "Below target", excess: "Excess", shortage: "Shortage" } as Record<string, string>,
  dParamNames: { safety: "safety stock", reserve: "reserve", minLevel: "min level", maxLevel: "max level", batchSize: "batch size", leadTimeDays: "lead time", capacity: "capacity", coverageDays: "coverage days" } as Record<string, string>,
  colWhy: "Why",
  planFor: "Production plan for",
  week: "week",
  createNow: "Create plan now",
  downloadPdf: "Download PDF",
  noPlanYet: "No plan has been created yet. Press \u201cCreate plan now\u201d.",
  lastRun: "Last created",
  manual: "manually",
  scheduled: "automatically",
  source: "Source",
  fileVersion: "file version",
  runFailed: "The plan could not be created",
  line: "Line",
  lineNames: { 1: "Hummus", 2: "Falafel", 3: "Sauces", 4: "Repacking" },
  product: "Product",
  cartons: "Cartons",
  colStock: "Stock",
  colOrders: "Orders",
  colAhead: "Orders ahead",
  colSuggested: "Suggested",
  colPlanner: "Planned in file",
  colSpec: "Spec",
  colAllergen: "Allergen",
  colBrand: "Brand",
  colMarking: "Marking",
  colUnit: "Unit",
  colKgPerCarton: "kg per carton",
  colQuantity: "Quantity on PlayPlan",
  autoGuess: "From name",
  registerSaveHint: "Changes are saved when you press Save. Grey text is a suggestion from the product name.",
  registerTitle: "Product register (line, allergens, brand ...)",
  registerLocalNote: "In the trial the register is only kept in this browser. Press \u201cCreate plan\u201d again after changes. Export the register as a file to move it to another computer.",
  exportRegister: "Export register (.json)",
  importRegister: "Import register",
  importFailed: "The file could not be read as a product register.",
  quantityBasis: "Quantity on PlayPlan",
  basisOptions: { suggestion: "Suggestion (orders minus stock)", orders: "Only that day's orders" },
  ppDate: "Production date:",
  ppSignature: "Signature - team leader",
  ppCols: ["Art no", "Seq no", "Article description", "Line", "Spec", "Qty cartons/pallet", "Allergen", "Brand", "Marking", "Cleaning (Full/Rinse)", "Start-up / changeover checks", "Comments"],
  ppLineNames: { 1: "Hummus", 2: "Falafel", 3: "Sauce", 4: "Repack" },
  ppFreeRows: "Test runs / other",
  ppPage: (n: number, of: number) => `Page ${n} of ${of}`,
  ruleExplain: (days: number) => `Suggested = orders that day + orders ${days} day(s) ahead - expected stock.`,
  lookahead: "Also cover orders for",
  lookaheadOption: (n: number) => (n === 0 ? "Same day only" : `${n} day${n > 1 ? "s" : ""} ahead`),
  total: "Total",
  nothingOnLine: "Nothing to produce",
  problems: "Problems in the file",
  noProblems: "No problems found in the file.",
  productsIntro: "Fill in the line, spec, allergens, brand and marking for each product. They are printed on the PlayPlan. New products are highlighted.",
  productsEmpty: "No products yet. Create a plan first and the products are read from the file.",
  notAssigned: "No line",
  isNew: "New",
  save: "Save",
  saved: "Saved.",
  savedAndReplanned: "Saved and the plan was recreated.",
  runTime: "Daily run time (Swedish time)",
  autoRun: "Create the plan automatically every day",
  autoRunHelp: "Each run creates the plan for the next day.",
  language: "Language",
  orderFile: "Order file",
  orderFileHelp: "A local sample file is read for now. The OneDrive connection is added once the company's Microsoft 365 account exists.",
  invalidTime: "Enter the time as HH:MM, e.g. 15:00.",
  createdAt: "Created",
  trialTitle: "Trial version",
  trialIntro: "Upload the order file (Excel) and choose which day the plan is for. The file is not stored.",
  trialLinesNote: "If no line is chosen in the product register, it is guessed from the product name (hummus/spreads \u2192 1, falafel/burgers \u2192 2, sauces/pressed garlic \u2192 3, repacking \u2192 4). Products it does not recognise are shown as problems.",
  orDate: "Or a date",
  orderFileLabel: "Order file (.xlsx)",
  planDay: "Plan for",
  weekdays: { 1: "Monday", 2: "Tuesday", 3: "Wednesday", 4: "Thursday", 5: "Friday", 6: "Saturday", 0: "Sunday" },
  nextWorkingDayOption: "Tomorrow",
  createPlan: "Create plan",
  working: "Working\u2026",
  uploadErrors: {
    no_file: "Choose an Excel file first.",
    too_large: "The file is too large (max 4 MB).",
    not_xlsx: "The file must be an Excel file (.xlsx).",
    unreadable: "The file could not be read. Is it a valid .xlsx file?",
  },
  problem: (p: Problem): string => {
    switch (p.kind) {
      case "sheet_missing": return `The sheet \u201c${p.sheet}\u201d (year + week) is missing from the file.`;
      case "header_missing": return `The sheet \u201c${p.sheet}\u201d has no \u201c${p.column}\u201d column.`;
      case "day_missing": return `The sheet \u201c${p.sheet}\u201d has no \u201cPlan ${SV_DAYS[p.day]}\u201d column.`;
      case "invalid_number": return `Row ${p.row}, ${p.product}, column \u201c${p.column}\u201d: \u201c${p.value}\u201d is not a valid number of cartons (counted as 0).`;
      case "unknown_product": return `${p.product}: no line chosen. Pick a line under Products & lines.`;
      case "columns_dropped": return `Sheet ${p.sheet}: the columns ${p.columns.map((c) => `\u201c${c}\u201d`).join(", ")} after \u201c${p.after}\u201d were not read as customers. Check the order file.`;
    }
  },
};

export function t(lang: Lang): Dict {
  return lang === "en" ? en : sv;
}

/** Plain-text labels for browser components (the trial page, the register editor), so no functions. */
export function trialLabels(lang: Lang) {
  const { problem: _problem, ruleExplain: _rule, lookaheadOption: _opt, ppPage: _page, dProjectionDesc: _pd, ...plain } = t(lang);
  return { ...plain, lookaheadOptions: [0, 1, 2, 3].map((n) => t(lang).lookaheadOption(n)) };
}
export type TrialLabels = ReturnType<typeof trialLabels>;

const locale = (lang: Lang) => (lang === "en" ? "en-GB" : "sv-SE");

/** e.g. "måndag 21 december 2026" */
export function formatPlanDate(date: string, lang: Lang): string {
  return new Intl.DateTimeFormat(locale(lang), { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${date}T00:00:00Z`));
}

/** e.g. "2026-12-20 15:00" on the factory clock */
export function formatTimestamp(iso: string): string {
  return new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Stockholm" }).format(new Date(iso));
}
