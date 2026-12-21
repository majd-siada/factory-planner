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
(hummus → 1, falafel → 2, sås/sauce → 3, ompack/repack → 4) unless set in the product register.
The trial keeps the product register in the browser (localStorage), with JSON export/import.

1. vercel.com → sign up with GitHub → **Add New → Project** → import `factory-planner`.
2. Before **Deploy**, open **Environment Variables** and add `SITE_PASSWORD` = a password of your choice.
3. Deploy. Share the `*.vercel.app` link and the password.

Try it locally: `TRIAL_MODE=1 SITE_PASSWORD=test npm start`.

## Excel layout the app expects (the factory's real order file)

One sheet per **week**, named last digit of year + ISO week (`250` = 2022 week 50; `2652` also works).
Row with `Artikelnr` / `Artikel` headers; `Inv. Jeeves` = stock at the start of the week. Each day is a block:

| Ordersum. | Saldo | Inv. | Plan MÅN | customer | customer | … |
|---|---|---|---|---|---|---|

Columns move from week to week, so everything is found by header text.

## Rules

1. Plan date = tomorrow (all 7 days are working days), Stockholm time.
2. Expected stock = `Inv. Jeeves` + (Plan − orders) for each earlier day of the week.
3. **Suggested production** = orders that day + orders for the next N days (setting, default 1) − expected stock, never below 0.
4. The planner's own `Plan` number for that day is shown next to the suggestion.
5. Each product goes on its line by article number (set once under *Products & lines*; guessed from the name in the trial).
6. The PDF is the factory's **PlayPlan**: A4 landscape, grouped by line with an order number per line,
   spec / quantity / allergen / brand / marking from the product register, blank cleaning, check and comment
   cells, a team-leader signature box and free rows for test runs. Quantity = the suggestion (default) or
   only that day's orders (setting). Products counted in kg (falafel) show "kg (dfp)".
7. Problems are listed: missing week sheet / column, invalid numbers, product with no line.

Check against a real file (kept out of git): `REAL_ORDERS_FILE=/path/file.xlsx npx vitest run tests/real-file.test.ts`.

## Structure

- `src/lib/planning.ts` – the rules (pure functions, fully tested)
- `src/lib/dates.ts` – working days, Stockholm clock, ISO week
- `src/lib/order-source.ts` – where the workbook comes from (local file now, OneDrive/Graph later)
- `src/lib/run-plan.ts` – one plan run (used by button and schedule)
- `src/lib/scheduler.ts` + `instrumentation.ts` – daily automatic run with 3 retries
- `src/lib/products.ts` – product register (line, spec, allergen, brand, marking, unit), defaults from the name
- `src/lib/db.ts` – SQLite: settings, product register, plan runs
- `src/lib/pdf.ts` – PlayPlan PDF
- `src/lib/i18n.ts` – Swedish / English texts
- `src/app/` – pages: Plan, Products & lines, Settings

## Not yet built (deferred)

- Microsoft 365 sign-in and the OneDrive connector (needs the company account). Until then the app
  has **no login**, so it listens on 127.0.0.1 only and must not be exposed to the internet.
- Saving the PDF to OneDrive, automatic printing, hosting.

## Inventory API (server mode only, 404 in trial)

Rules: `docs/business-rules.md`; code: `src/lib/inventory.ts` (pure), `src/lib/inventory-model.ts`, `src/lib/inventory-service.ts`.

| Route | Purpose |
|---|---|
| `GET /api/inventory?date=D` | Per product: stock position, forecast, target, net requirement, batch-rounded recommendation, status, dates, plain-language `explanation`; each parameter carries `assumed: true` when it is a data-derived default |
| `GET /api/projection?date=D&days=N` | Day-by-day projected end-of-day stock (`stock` = nothing more made, `withPlan` = with the planner's Plan cells) and target |
| `POST /api/movements`, `GET /api/movements` | Record/list `count` (physical count, start of that day), `production`, `shipment`, `receipt`, `adjustment` |
| `POST /api/production/{articleNo}/complete` | Record actual production for a day (default: latest plan's quantity); posting again replaces it. Later plans use it instead of the planner's Plan |
| `PUT /api/product-params` | Set safety, min/max, batch size, lead time, capacity, coverage days, strategic reserve per product (`null` = back to assumed default) |

Tables: `inventory_movements`, `product_params`. Confirmed orders are counted once, in the forecast (`reserved` is 0 until reservations exist).
