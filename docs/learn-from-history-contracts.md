# "Learn from history": contracts (Lead)

Queued AFTER the browser-parse batch is merged; branch from the latest `origin/main`. Everything in cartons. Learning runs in the browser (Web Worker, progress) together with parsing; the learning logic is PURE and browser-safe (no node:* imports), shared with the server path (future OneDrive daily run). The real workbook never enters git; tests use a synthetic workbook generated in the test run (week 53 of 2026, 653 -> 701 boundary, helper sheets, a disappearing product, a new product).

## 1. Principles
- Learned values are SUGGESTIONS flagged `assumed, confirm`. A value the user typed ALWAYS wins and is never overwritten. Every value shows its source: `user` | `learned` (+ evidence). One-click "accept" turns a learned suggestion into a user value.
- Re-learning on a new file MERGES with what is stored; it never wipes user values. Learned values may be refreshed (they are suggestions); user values and accepted values never are.
- Inactive products are never deleted; a product that reappears becomes active again.
- Demand forecasting stays: same-weekday average over the last 4 weeks for days not filled in. History window for learning: up to ~104 week sheets.

## 2. Types (Back end, `src/lib/learn-types.ts`, push first)
```
LearnSource = "user" | "learned"
Learned<T> = { value: T | null, source: LearnSource, evidence?: { weeks: number, min?: number, median?: number, max?: number, events?: number }, reliable: boolean, reason?: string }
LearnedProduct = { id, name, line: Learned<1|2|3|4|5>, spec?, kgPerCarton?, firstSeenWeek: string, lastSeenWeek: string, active: boolean, isNew: boolean,
   palletSize: Learned<number>, reserve: Learned<number>, safety: Learned<number>, maxLevel: Learned<number>, productionWeekdays: number[] /* 0-6 share >= threshold */, weeksWithProduction: number }
LearnedLine = { line, typicalCartonsPerDay, maxCartonsPerDay, perShift?: { typical, max }, palletsPerShift: Learned<number>, shiftsDefault: Learned<1|2>, shareTwoShiftDays: number, groupByWeekday: { weekday, group, share }[] }
Seasonality = { byWeek: { isoWeek: number, avgCartons: number }[] } // information only
LearnResult = { products: LearnedProduct[], lines: LearnedLine[], seasonality: Seasonality, weeksRead: number, firstWeek, lastWeek, summary: { newProducts: string[], stoppedProducts: string[], reactivated: string[], changed: { id, field, from, to }[] }, warnings: Problem[] }
LearnSettings = { inactiveAfterWeeks: number /* default 26, 1..260 */, minEventsReliable: number /* default 4 */ }
```
Stored with AppSettings (browser): `settings.learned: LearnResult-like store + user values` and included in JSON export/import (sanitized, bounded, old settings without it must load).

## 3. Pure functions (Back end, `src/lib/learn.ts`, TDD, sv/en explanations)
- `learnFromSheets(sheets, register, settings, learnSettings, now) -> LearnResult`: uses only week sheets (name pattern + header found; helper/template sheets ignored silently); uses the last up to 104 weeks; week 53 and the 653 -> 701 boundary handled.
- Register rows: id, FULL sheet name (digits allowed), suggested line via existing name rules ("hinkar" -> 5; Vitlök Pressad -> 2, Toum -> 1), spec + kg per carton from the name, first/last seen, active/inactive (no orders for `inactiveAfterWeeks`), new = not in the register before this load.
- palletSize: existing usual-production-multiple rule (gcd/mode of the production quantities), over the window; reserve/safety/maxLevel: existing percentile rules over the window.
- Production pattern: weekdays on which each product/group is usually produced; group per weekday (information only; the net-requirement group choice stays the rule).
- Line capacity: typical and max cartons produced per day per line (per shift when 2 shifts), converted to pallets using the product pallet sizes -> `palletsPerShift` suggestion; empty stays "enter capacity" until the user accepts/types; share of one- vs two-shift days -> `shiftsDefault`.
- `reliable=false` + `reason` when evidence is too thin (events < minEventsReliable, fewer than N weeks), shown as such, never silently trusted.
- `mergeLearned(stored, fresh, userValues) -> merged`: user/accepted values untouched; summary of what changed.
- `acceptLearned(stored, key) -> stored` turns a suggestion into a user value.
- Engine precedence for each parameter: explicit user value > accepted > learned (assumed) > existing data-derived default (assumed). Capacity/shifts: empty until accepted/typed (learned suggestion is shown, not applied silently) UNLESS the user accepts.

## 4. UI (Front end)
- "Learned from history" view in the Product Register (per product: suggested line, pallet size, reserve, safety, max, new/inactive chips, evidence min/median/max + weeks, source chip `learned from N weeks` / `set by you`, accept button, filter for new/inactive/unreliable) and on the Capacity page (per line: typical/max per day and per shift in pallets, shift share, suggested palletsPerShift/shifts with evidence and accept). Seasonality as a small information chart/table. After each load a "What changed" summary card (new, stopped, reactivated, changed values). Inactive products are left out of the plan and capacity but visible (greyed, filter). New products flagged (warning, never blocking). Learning progress in the worker progress line ("Learning from history..."), sv/en, restyled design system, a11y.
- Learned products fill the register automatically (name, article number, line, spec) without typing.

## 5. Tests (QA)
Synthetic workbook generated in the test run (never committed) with: >= 104 weeks incl. week 53 of 2026 and the 653 -> 701 boundary, helper/template sheets (ignored), a product that disappears (-> inactive after the threshold, stays in the register, reappears -> active), a new product (flagged new), a hinkar product (line 5), products with too few events (reliable=false), two-shift days. Cases: register filled without typing; user value never overwritten on re-learn; accept turns suggestion into user value; export/import keeps both; inactive/new behaviour + summary; pallet-size/reserve/capacity/shift suggestions flagged assumed; engine precedence; seasonality present; performance (104 sheets, ~6 MB: report parse/learn/plan times, UI responsive, long tasks); sv/en; desktop + 375px; axe; old settings without `learned` load. If the real workbook is available locally (attached to the QA session by the user): run it, report aggregates/timings and which learned suggestions look unreliable (events too few); NEVER commit anything derived from it beyond aggregate numbers in reports.
