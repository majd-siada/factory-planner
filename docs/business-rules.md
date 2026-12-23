# Business rules (derived from the 2022-23 order workbook)

Status: draft for review. Source: Orderstock_2022-2023 workbook. The real workbook and any extract of it stay out of git (use `REAL_ORDERS_FILE`). Re-run the analysis with `scripts/analyze-history.py`.

## Phase 1 findings (read-only analysis of the workbook; 2,375 product-weeks, 69 products)
**Sheet mechanics (formulas read directly)**
- Each day block is `Ordersum | Saldo | Inv. | Plan <day> | customer columns...`.
- Day orders = sum of the customer columns.
- Saldo (end-of-day stock) = previous Saldo + Plan - Ordersum. In formulas: `AA = L + M - Z`.
- Monday starts from `Saldo Fredag`, which links to the previous week's final Saldo (`='249'!BX5`).
- `Inv. Jeeves` is the physical stock count from the ERP. It is typed in (sometimes as a formula like `=51+51+51`) and resets the book stock.
- `Plan` cells are the planner's manual decision. There is no formula behind them.
- The row-3 numbers above the customer columns look like customer/delivery codes.

**What the planner actually does (the planner's decisions, 2022-23)**
- A product is made on a given day about 1,730 times. It is sold on about 1,858 other product-days without being made that day, so most days are served from stock.
- Where Plan > 0 and the next day's order is known, production covers that day's orders plus the next day's in only 958 of 1,407 cases (68%). It covers that day's orders alone in 1,462 of 1,730 cases (85%). The planner often builds a buffer, but it is a judgement call, not a fixed rule.
- After a production day, end-of-day stock is a median of 2.1x the next day's orders. The quartiles are 1.2x and 3.7x.
- Negative Saldo (shortage) occurs 91 times, which is about 1% of all cells.
- Quantities come in **pallet-sized batches**:
  - Hummus 275gx6: multiples of 144 cartons (288, 432, 576, 720).
  - Coop 200g: multiples of 162.
  - The `Mall` sheet itself divides by 144 (`=K69/144`) to count pallets.
- Production is spread across the week (plan>0 counts Mon-Fri: 430, 372, 310, 295, 323). Monday is heaviest because Fri-Sun orders are covered.
- A note in the sheet says Finland/Norway orders cannot be packed and shipped the same day. That is the reason for the look-ahead.
- Each product also has kg per carton (`CD`, e.g. `=0.275*6`), unit prices (`Utpris`) and weekly kg totals. These are the data behind the capacity and value views.
- `Påfyllnad` holds replenishment orders against `Disp Saldo SAB <date>`. SAB looks like an external warehouse or 3PL. The workbook has no multi-warehouse breakdown beyond this, so multi-warehouse support will be a configurable stub.

**What the workbook does NOT contain (so these stay configurable, not invented)**
- Safety stock, min/max levels, a strategic reserve and expiry/shelf-life data.
- Production lead time, line capacity and minimum batch sizes. Pallet multiples are only a *pattern* in the data.
- Supplier lead times and seasonality. Seasonality can be estimated from the 2022-23 sales history.
- Reserved stock and confirmed incoming stock. Confirmed orders are the closest thing to reservations.

**Defects found in the current app's reading of the file (fix in implementation)**
1. The last block (Saturday) has no closing `Ordersum`, so `end === -1` leaves it with no customer columns. Saturday and Sunday orders are read as 0, which breaks the new 7-day week.
2. The look-ahead stops at the end of the sheet. Friday, Saturday and Sunday plans never see next Monday's orders, which sit on the next week's sheet. Stock does not carry across the week boundary either (`Saldo Fredag`). Today the plan restarts from `Inv. Jeeves`.
3. Expected stock for earlier days uses the planner's `Plan`, not actual production.
4. The `Ordersumma` spelling variant is handled, but the price/kg columns to the right of the last block must be excluded.
5. `npm test` and typecheck cannot run until `npm install` is done in this checkout.

## Proposed business rules (for your review)
Per product `p`, per date `d`, the engine will compute and explain:

1. **Stock position** = on-hand (last `Inv. Jeeves` count, rolled forward by actual production minus shipments) - reserved (confirmed orders not yet shipped) + confirmed incoming. Stock carries across weeks.
2. **Forecast demand over the coverage period** = confirmed orders in the file for the next C days (the coverage length). Beyond the filled-in days, use the average of the same weekdays from the last K weeks of the 2022-23 history.
3. **Target inventory** = forecast demand over the coverage period + safety stock. Your formula is kept exactly.
   - Safety stock default: the observed buffer (e.g. P25 of "end-of-day stock / next-day orders" per product, from history). It is configurable per product and starts as a data-derived suggestion, not a fixed percentage.
4. **Net production requirement** = `MAX(0, Target Inventory - Current Stock Position)`.
5. **Batch rounding** = round up to the product's batch size (pallet multiple). The default is the pallet-size pattern found in the history, and it can be edited. Cap by line capacity when that value is configured.
6. **Production date** = the latest day that still meets the first shortage, minus lead time. This is the "when should production start" answer.
7. **Next production cycle** = the first date the projected stock falls below target again.
8. **Excess stock** = stock above max level (default: 2x the 75th-percentile historical cover, configurable). **Shortage prediction** = projected stock < 0 within the horizon.
9. **Every recommendation carries a plain-language explanation** with the numbers behind it, for example: "stock 120 + 0 incoming; orders next 2 days 480; safety 90; required 450 -> rounded to 576 (4 pallets)".
10. Lead time, safety stock, min/max, batch size, capacity and coverage days live in a settings table. A product with no value uses the data-derived default and is flagged **"assumed, confirm"** on screen.



## Implementation notes (back end)
- **Production completed supersedes manual production:** "Production completed" (`POST /api/production/{articleNo}/complete`) is the actual quantity for a product and day. It replaces an earlier completion and any manual `production` movement for that day; a manual `production` movement posted afterwards is refused with 409 `production_already_completed`. No double counting.
- **Plan vs recorded production:** for past days, recorded production is used; if nothing is recorded the planner's Plan counts as made (the workbook's own Saldo rule). The plan view and the inventory view use the same rule.
- **Receipts:** only receipts inside the coverage window count in the stock position; every receipt is added to the projection on its own date.
- **Dropped columns:** headers after a stop-word header (Order, Pris, Utpris, Kg ...) in the last day block that look like customers are reported as a `columns_dropped` problem (sheet, the stop header, up to 8 names) instead of being ignored silently.

## Round 2 rules (back end)
- **Reserve always reduces availability:** `available = on hand - strategic reserve - reserved` (can be negative); `position = available + incoming`. The target, net requirement, recommendation, status and projection all start from the position. Example: reserve 1000, on hand 700, orders 4000 -> available -300, net requirement 4300 (before batch rounding). The reserve is editable per product (register page and `PUT /api/product-params`).
- **Pallet rounding (rule-based, in cartons):** `cartonCount` = cartons per pallet (register field). The required quantity is rounded UP to whole pallets of that size, e.g. 4300 -> 4320 = 30 pallets x 144. If `cartonCount` is empty, the data-derived batch size is used and flagged "assumed, confirm". An explicit `batchSize` in product_params overrides both. Capacity still caps in whole pallets.
- **Day picker is date first:** the plan is for a date (default tomorrow, Stockholm); the weekday is derived from it.
- **Falafel group defaults (assumed, editable):** pack 2x2 (e.g. 2kgx2) = Large, every other falafel = Small. Hummus: <=200 g Small, >=275 g Medium/Large, 10 kg flexible. Vitlök Pressad line 2, Toum line 1.

## Plan = inventory (one calculation)
The PlayPlan suggestion and the inventory view use the SAME calculation (`requirement()` in `src/lib/inventory.ts`, fed by `computeInventory`): `available = on hand - reserve - reserved` (may be negative); `position = available + incoming`; `net = max(0, target - position)` with `target = forecast over the coverage period + safety` (a set minimum level lifts it); production = `net` rounded UP to whole pallets in cartons, capacity caps in whole pallets. Pallet size precedence: explicit `product_params.batchSize` > register `cartonCount` > data-derived batch (flagged assumed). A look-ahead of N days means a coverage of N + 1 days. The plan therefore also reflects recorded movements (production completions replace the planner's Plan), receipts, history-estimated unfilled days and the derived safety stock. `quantityBasis: "orders"` still prints the day's orders. Plan items carry `reserve, available, position, netRequirement, rounded, pallets, palletSize, batchSource, assumed` (optional: old stored runs load without them) and `explainPlanItem(item, lookahead, lang)` gives the sv/en text.

## PPIC batch (back end)
- **Capacity & shifts:** lines run 1 or 2 shifts (default line 1: 1, line 2: 2, lines 3-4: 1; per-date override). Capacity is `palletsPerShift` (pallets = cartons / the register's cartonCount); **null = not entered, never invented**: the plan is then not split and says "enter capacity". With 2 shifts the Day plan is filled up to capacity in order of EARLIEST SHORTAGE first (ties: larger requirement, then article no.; strict priority), the rest goes to the evening; manual moves win; the group is the same in both shifts. Over capacity never drops quantity: it is flagged with the pallets over. Spare capacity gives SUGGESTIONS (one pallet each, from the chosen group, never flexible, only with a known pallet size), never added silently.
- **Allergen sequence:** products with the same allergen set (normalised, order-insensitive; empty = none) run consecutively; changes = distinct sets - 1 (the minimum). The planner can override the order per date/line/shift.
- **Line 5 Hinkar:** a product whose name contains "hinkar" defaults to line 5: standalone, no group, outside the hummus capacity and groups (it has its OWN shifts and pallets per shift, null = not entered; over capacity is flagged and never drops quantity), never in needsManualAdd, ALWAYS on the plan when it is on the workbook (even with 0), own section at the bottom, planner's Plan shown next to the quantity. The default "10 kg hummus is flexible" rule is removed.
- **Forecast adjustments:** per product or per line, percent or absolute cartons/day over a date range, with a reason shown in every explanation ("+20% promotion"). Applied once, in the forecast, so inventory and plan agree.
- **KPIs** (`computeKpis`, `/api/kpi`): from the workbook alone; Plan cells are the production. Shortage = orders not covered by stock + Plan (negative Saldo); cartons not produced = the unmet quantity; excess = stock above 2 x the 75th percentile of the product's own levels; utilisation = planned pallets / capacity (null if not entered); forecast accuracy = WAPE of the same-weekday 4-week average; plan match = engine suggestion (stock, orders today + tomorrow, whole pallets) within ONE pallet of the planner's Plan.
- **Settings** live in the browser (localStorage + JSON export/import) and travel with requests (`settings` field / body); the server validates (`sanitizeSettings`, `POST /api/settings/validate`) and never stores them.
- **Language of stored text:** adjustment labels, the shift sentences and per-item explanations are generated in English when a plan is stored. Every consumer renders them in the UI language: `explainPlanItem(item, lookahead, lang)`, `localiseShifts(shifts, lang)` (the plan JSON routes do it for the request's `lang`); the stored numbers are language-neutral.
- **KPI shortages** count how much the deficit GREW that day (capped at the day's orders): a standing backlog is not counted again. Utilisation counts every day of the period for a line whose capacity is entered (idle days are 0 pallets), so a line that runs 2 of 30 days shows a low %.
- **Manual column mapping (`columnMap`):** the plan request (trial multipart field `columnMap` = JSON, POST /api/plan body `columnMap`) may map `id` (Artikelnr), `name` (Artikel) and `stock` (Inv. Jeeves) to a header text (exact, case-insensitive) or a 0-based column index. Automatic detection stays the default and wins where it finds the column; the map is used per sheet only where it finds nothing. An invalid map is a 422 {errors:[{path, code}]}; a valid map that matches no column is only a warning (`column_map_unmatched`, in problemsDetail) and the plan is still made.

## Final plan override (planner's final quantity)

Contract (browser-only settings, like the rest of `AppSettings`; they travel in the plan request as before):

- `AppSettings.finalQuantities?: { date: "YYYY-MM-DD", productId: string, quantity: number }[]`. `quantity` is a non-negative WHOLE number of cartons (0 allowed, max 10,000,000). At most one entry per date + product, at most 5000 entries. Removing the entry removes the override. Missing field (old settings/exports) = no overrides; `sanitizeSettings` always returns the field (`[]`).
- Validation (`sanitizeSettings`, `POST /api/settings/validate` -> 422 `{errors:[{path,code}]}`): `finalQuantities` not an array `invalid`; over 5000 `too_many`; `.i.date` `bad_date`; `.i.productId` `invalid`; `.i.quantity` `not_number` / `negative` / `not_whole` / `range`; a repeated date + product `finalQuantities.i` `duplicate`.
- Plan item (`PlanItem`) when overridden: `quantity` = the final quantity (so line totals, the plan total, pallets, shift capacity and the PDF follow it), `suggested` = the engine's quantity (NEVER changed), `finalQuantity`, `overridden: true`, `difference` = final - suggested, `finalPallets` = final / pallet size (fractional). `cartons`, `rounded` and the net requirement stay the engine's. The explanation starts with "Planner's final quantity X (suggestion Y, +/-Z)." (sv: "Planerarens slutliga mängd X (förslag Y, +/-Z).").
- Override 0: the item stays in `lines[]` (visible, `overridden`) but is not in the shifts (day/evening lists, used pallets). An override > 0 for a product that is not on the plan (fill suggestion / candidate) puts it on the plan with `suggested` 0. Hinkar is included.
- Shifts: used pallets = final cartons / pallet size; over capacity is flagged as before (never dropped).
- PDF: prints the final quantity; an overridden row has "förslag: Y" / "suggestion: Y" in the comments column.
- KPI `plannedVsRequired` and `utilisation`: the final quantity is the planned quantity of that product-day (the other KPIs are workbook-only).
- Implementation: `src/lib/final-quantities.ts` (pure `applyFinalQuantities`), wired in `planWithRegister` before the shift split.

## Browser-side parse and plan (shared engine)

The real workbook (about 6 MB) is bigger than Vercel's 4.5 MB request limit, so the browser parses it and plans itself (browser limit `MAX_BROWSER_UPLOAD_BYTES` = 10 MB in `src/lib/limits.ts`; the server keeps `MAX_UPLOAD_BYTES` = 4 MB for uploads it still accepts).

- `src/lib/plan-engine.ts` (pure, browser-safe): `buildPlanResponse(input)` -> the plan JSON, `buildKpiResponse(input)` -> the KPI JSON, `computePlanRun(input)` -> the raw run, `buildPlanPdf(input)` in `src/lib/pdf.ts` -> PDF bytes. Input = parsed `sheets` (`{name, rows}[]`, the shape `parseWorkbook` returns) + the browser's `settings`, `register` (RegisterRow[] or map), `columnMap`, `date`, `lang`, `lookahead`, `basis`, `groupOverride1/2`.
- Errors: `RequestError(code)` (400: `invalid_date`, `invalid_range`, `invalid_line`), `SettingsInvalidError` / `RegisterInvalidError` (422, `{errors}`), the same bodies the routes answer with.
- The routes (`/api/trial/plan`, `/api/kpi`) parse the upload on the server and call the same functions; `/api/plan` (normal mode, server order source and database) ends in the same `planResponseBody`.
- No module reachable from `plan-engine.ts` or `pdf.ts` may import `node:*`, `fs`, `better-sqlite3`, `next/*` or the spreadsheet parser (`tests/plan-engine.test.ts` walks the import graph and fails otherwise; type-only imports are fine).

### Week sheets in the real workbook

- A week sheet needs a week-code NAME (digit + ISO week 01-53, e.g. 517, 653, 701, or 2-digit year + week, e.g. 2653) AND the header row (Artikelnr + Artikel + a "Plan <day>" column, found by content on any of the first 50 rows; the header is row 3 in the real file; the first "Artikelnr" column is the article number). `isWeekSheet` / `findWeekSheet` in `planning.ts`. Template ("Mall") and helper sheets ("Kampanj 275g", "Plan långtid", "bemanning", "Blad1" ...) are ignored silently: no problem, no sheet_missing. A week-named sheet without a header is still found, so the plan reports header_missing for it.
- ISO week 53: 2026-12-28..2027-01-03 is week 53 of 2026 (sheet 653); 2027-01-04 is week 1 of 2027 (sheet 701). Stock carry-over, the look-ahead and the 4-week same-weekday history cross the boundary (tests/week-sheets.test.ts).

## Learn from history (Back end part)

Contract: `docs/learn-from-history-contracts.md`. Types: `src/lib/learn-types.ts`. Functions (pure, browser-safe, no Node imports; guard test): `src/lib/learn.ts`.

- `learnFromSheets(sheets, register, settings, learnSettings, now, onProgress?)`: reads the latest <= 104 REAL week sheets (name pattern + header; template and helper sheets ignored silently; the one-digit year of a sheet name is the year ending in that digit closest to `now`; 653 -> 701 and week 53 handled). Per product: FULL name, suggested line (existing name rules), spec / kg per carton, first / last week with orders or production, active (orders within `inactiveAfterWeeks` = 26 weeks; never deleted, reappearing = active), `isNew` (not in the register, only when a register exists), `palletSize` (the existing usual-production-multiple rule over the window; value only from 3 production events, reliable from `minEventsReliable` = 4), `safety` (existing P25 rule, needs 8 observations), `maxLevel` (2 x P75 of positive end stock, reliable from 16 days), `reserve` (a policy, not learnable: null unless the register has it), production weekdays (share >= 40 % of the product's production weeks). Register values (line, cartons per pallet, reserve) are the USER's (`source: "user"`) and never replaced. Not reliable = `reliable: false` + `reason` (`too_few_events` / `no_data`), shown as such.
- Per line: typical / max cartons per production day; two-shift days = days with more than 1.6 x a normal (lower-half median) day, counted per shift (half); `palletsPerShift` suggestion = the 90th percentile of pallets per shift (rounded up; pallets via each product's pallet size, the line's median size where unknown), `shiftsDefault` = 2 when at least half the production days look like two-shift days; reliable from 20 production days. Capacity stays "enter capacity" until the suggestion is accepted/typed. `groupByWeekday` and seasonality are information only.
- `mergeLearned(stored, fresh, userValues?, {settings?, now?}) -> {store, summary}`: user / accepted values are never overwritten; learned values are refreshed; products missing from the new file are kept (inactive). Summary: `newProducts` (not on the first run), `stoppedProducts`, `reactivated`, `changed` {id, field, from, to} (learned values only; line capacity ids are `line:<n>`). `acceptLearned(store, key)` makes one suggestion the user's. `explainLearned(learned, lang)` gives the sv/en sentence.
- `AppSettings.learned?: LearnedStore` (browser settings + JSON export/import). `sanitizeSettings` validates and bounds it (`learned.products.<i>.palletSize.value:negative`, `...:invalid`, `learned.products:too_many` (20,000), duplicates, lines <= 5 ...); old settings without it load. Size: about 0.75 KB per product in JSON.
- Engine precedence per parameter: explicit product_params setting > register (cartons per pallet) > accepted (user) > learned (assumed, only when reliable) > data-derived default (assumed). `batchSource` is `"learned"` for a learned pallet size. An accepted line is used when the register has none. Inactive products with no orders in the plan horizon are left out of the plan and the capacity (a stale inactive flag never hides a product that has orders).

Real-file corrections (learn):
- Two "Artikelnr" columns: the one whose rows hold the most numbers is the article number (a tie keeps the first). In the real sheets column A is a text label and column B the numeric article number; learned ids are therefore digits only and stable when the label changes. Applies to `parseWeekSheet`, so the plan, KPIs and learning agree.
- A learned pallet size is suggested only when it is plausible: at least 12 cartons AND a pattern (the most common quantity covers 30 % of the events, or at most half of the events are distinct quantities). Otherwise `value: null`, `reason: "no_pattern"` (production quantities in "Plan" are often exact cartons, not pallet multiples). Fewer than `minEventsReliable` events stays `too_few_events`.
- Cartons are converted to pallets for a line's `palletsPerShift` only when at least 80 % of the line's produced cartons belong to products with a trusted pallet size (register or reliable learned); otherwise the pallet figures and the suggestion are null (the per-day cartons stay).

## Stock building ("build stock like the planner does")

Contract: `docs/stock-building-contracts.md`. Types: `src/lib/stock-build-types.ts`. Pure, browser-safe: `saldo.ts`, `stock-build.ts`, `learn-build.ts`, `outlook.ts` / `outlook-sim.ts`, `backtest.ts` (guard test).

- **Day convention** (`saldo.ts`, the only place that applies it): `Saldo(D) = Saldo(D-1) + Plan(D-1) - Orders(D)`. Saldo(D) is the stock after D's orders and before D's own production; D's Plan reaches D+1 (the real file obeys this on 97.3 % of 25,319 transitions). `start(D) = Saldo(D-1) + Plan(D-1)`, `end(D) = Saldo(D) + Plan(D)`. Audit result: only the KPI shortage judged a day on `end` (D's own Plan covering D's orders); fixed, so KPI shortage counts can rise. Everything else (on-hand roll, shortage prediction, plan window, history for safety / max level) was already consistent.
- **Production type** per product: register `productionType` (the user's) > accepted learned > reliable learned > none (the existing coverage rule stays: the worked example 700/1000/4000 -> 4320 is unchanged). `buildDays` (default 2) and `fridayTarget` (default 0.9, 0..1.5) follow the same precedence and are flagged assumed until set.
- **Make to order**: the confirmed orders of the next order-day after D (estimates never count) minus the saldo, rounded UP to the product's pallet; no safety, no reserve, no building; 0 when there is no confirmed order.
- **Make to stock**: `target = demand of the next buildDays order-days (a day with expected demand > 0; a fraction for a non-whole number; confirmed, else the same-weekday 4-week average incl. next week's days, with the manual adjustments) + safety + reserve`; on Fridays the window is at least `fridayTarget x` next week's expected orders; `production = max(0, target - saldo)` rounded up to whole pallets, capped by capacity. `BuildExplanation` on the plan item (`item.build`), sentence sv/en via `explainBuild` / `explainPlanItem` ("next 3 order-days 1,420 incl. 600 estimated for next week ..."). Plan, inventory view and KPI plan-match use the same function.
- **Learning** (`learn-build.ts`): `productionType` = share of production runs (days with Plan > 0) that start at zero stock (saldo <= 0): >= 60 % order, < 30 % stock, in between by order frequency and volume (frequent orders and above-median volume = stock); `buildDays` = median order-days the stock after production covers (0.5..10, in halves); `fridayTarget` = median (Friday end stock after production / next week's orders), 0..1.5. All `Learned`, reliable from `minEventsReliable` runs; the register's values are the user's. Stored in `settings.learned` (validated); `setProductionType`, `acceptLearned`, `setUserValue`.
- **Outlook** (`buildOutlook`): next week = the week after the plan date's; per line and product expected demand (confirmed + 4-week average + adjustments), the build and the expected end-of-day stock per day, simulated day by day with the rule above (a product without a type is built as make to stock with the defaults; make to order builds only against confirmed orders). The weekly total is the figure to trust.
- **Backtest** (`runBacktest`): replays the history day by day on the workbook's own stock trajectory (and the engine's own simulated stock for the shortage / excess rates), compares produce / no-produce, the share within one pallet / 20 % (of the days the planner produced), cartons engine vs planner, per type and per line. "before" = the existing coverage rule, "after" = the stock-build rule with parameters calibrated per product (type, build days, Friday target, produce trigger) by a coordinate search on the older weeks; a change must beat the learned defaults by 3 % of the cost there, so noise is not fitted. Judged on the most recent 20 weeks the calibration never saw; train AND hold-out numbers are reported, plus the uncalibrated learned defaults. `tests/backtest.calibrate.real.test.ts` runs it on a real file (`REAL_ORDERS_FILE`, aggregates only).

Corrections from the real-file check (stock building):
- Inv. Jeeves: a 0 is a filler, not a count (in the real file 92 % of the Monday cells with a value are 0 and the sheet's own Saldo follows the carried stock). Only a value above 0 restarts the stock; blank and 0 carry the previous week's end stock over (`parseWeekSheet`: `startStockCounted`).
- The projection (`projectEndStock`, `series.stock` / `series.withPlan`) is the saldo series: stock after the day's orders; a day's own production reaches the next day, receipts count the day they arrive.
- `AppSettings.learned.backtest` (optional) keeps the last backtest numbers; `applyCalibration(store, report)` writes the per-product calibration into the learned values as suggestions (user / accepted values are never touched). `tryOutlookResponse({sheets, date?, register?, settings?, columnMap?, lang?})` is the exception-free outlook.

- **The sheet's own Saldo cells** (real sheets: `Ordersum. | Saldo | Inv. | Plan <day> | customers`): `parseWeekSheet` reads them into `days[wd].saldo` ONLY when the sheet's Saldo column is trusted: on at least 90 % of at least 20 informative (not all-zero) day transitions it follows Saldo(D) = Saldo(D-1) + Plan(D-1) - Orders(D). Then Monday's Saldo + Monday's orders is the week's opening stock (`startStockCounted`), and `saldoSeries` anchors each day on the planner's own cell (KPI, history for safety / max level, learning, backtest). An empty, zero-filler or inconsistent Saldo column is ignored (carry / count as before).
- **Backtest hold-out** leaves out the not-yet-filled tail of the file (weeks whose total Plan is under half the median of the 8 weeks before), named in `excludedWeeks`. The 61 % / 13.4 % baseline belonged to the 2022-23 file; the harness restates the baseline for whichever file it is run on.

**Opening stock (user decision, supersedes the earlier Inv. Jeeves notes):** the stock is CARRIED from the previous week whenever there is one (week end stock = start + Plan - orders over the week, recorded production where it exists). "Inv. Jeeves" opens ONLY the first week sheet of the file (and a product that is missing in the previous week). A count that differs from the carry never overwrites it: it is a typed warning `count_differs {sheet, row, product, count, carried}` ("count differs from carried stock", sv/en in `problems`; never blocking); a 0 filler is ignored silently. Applies to plan, inventory, KPI, learning, backtest and capacity (one rule: `startStockOf`, `computeInventory`, `saldoSeries` openings). A trusted Saldo column (above) still anchors each day on the planner's own cell.

Backtest guard and ranges: `BacktestReport.recommendation` is "calibrated" only when the calibrated stock-build rule beats BOTH the learned defaults and the old coverage rule on the hold-out weeks (produce agreement, by more than 1 point); otherwise "defaults" or "coverage" (keep the old rule). `applyCalibration` writes the per-product values only for "calibrated". Build days are 1 to 10 in steps of 0.5 (`BUILD_DAYS_RANGE`, register validation, learned values). Diagnostic for the Ordersum question: `tests/ordersum.diagnose.real.test.ts` (REAL_ORDERS_FILE, counts only).
