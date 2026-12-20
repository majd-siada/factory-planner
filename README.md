# factory-planner
Next-day production planner for a food factory. Reads weekly orders from a shared Excel file (OneDrive), sums cartons per product, assigns production lines and generates a printable PDF plan. Built with Next.js + TypeScript. Swedish/English UI.


Reads the weekly order workbook and produces the **next working day's production plan**
(product, line, cartons) as a screen and a PDF. Runs by button or automatically each day.

## Run it

```bash
npm install
npm run sample      # (re)creates data/sample-orders.xlsx
npm run build && npm start   # http://127.0.0.1:3000
npm test            # planning, file reading and scheduler tests
```

Environment variables (all optional):

| Variable | Default | Meaning |
|---|---|---|
| `ORDERS_FILE` | `data/sample-orders.xlsx` | Order workbook to read |
| `DB_FILE` | `data/planner.db` | SQLite database file |
| `DISABLE_SCHEDULER` | unset | `1` turns off the daily automatic run |
| `TRIAL_MODE` | on when `VERCEL=1` | Trial: upload Excel in the browser, nothing stored. `0` forces it off |
| `SITE_PASSWORD` | unset | If set, the whole site asks for this password (browser login box, any user name) |

## Trial on Vercel

Trial mode needs no database and no scheduler: testers upload the order Excel, pick the day,
see the plan and download the PDF. Lines are guessed from product names
(hummus → 1, falafel → 2, sås/sauce → 3, ompack/repack → 4).

1. vercel.com → sign up with GitHub → **Add New → Project** → import `factory-planner`.
2. Before **Deploy**, open **Environment Variables** and add `SITE_PASSWORD` = a password of your choice.
3. Deploy. Share the `*.vercel.app` link and the password.

Try it locally: `TRIAL_MODE=1 SITE_PASSWORD=test npm start`.

## Excel layout the app expects

One sheet per day, named `Måndag`/`Monday` … `Söndag`/`Sunday`.

| Produkt | Customer A | Customer B | … | Producerat (optional) |
|---|---|---|---|---|
| Hummus Classic 500 g | 100 | 50 | … | 0 |

## Rules

1. Plan date = next working day, Stockholm time. All 7 days are working days (`WORKING_DAYS` in `src/lib/dates.ts`), so this is tomorrow.
2. Read that weekday's sheet, sum cartons per product over all customers.
3. Subtract `Producerat` if present (never below 0).
4. Put each product on its line (set once under *Products & lines*).
5. Show problems: missing sheet/header, invalid numbers, produced > ordered, product with no line.

## Structure

- `src/lib/planning.ts` – the rules (pure functions, fully tested)
- `src/lib/dates.ts` – working days, Stockholm clock, ISO week
- `src/lib/order-source.ts` – where the workbook comes from (local file now, OneDrive/Graph later)
- `src/lib/run-plan.ts` – one plan run (used by button and schedule)
- `src/lib/scheduler.ts` + `instrumentation.ts` – daily automatic run with 3 retries
- `src/lib/db.ts` – SQLite: settings, product→line, plan runs
- `src/lib/pdf.ts` – PDF plan
- `src/lib/i18n.ts` – Swedish / English texts
- `src/app/` – pages: Plan, Products & lines, Settings

## Not yet built (deferred)

- Microsoft 365 sign-in and the OneDrive connector (needs the company account). Until then the app
  has **no login**, so it listens on 127.0.0.1 only and must not be exposed to the internet.
- Saving the PDF to OneDrive, automatic printing, hosting.
