# PPIC feature batch: contracts (Lead)

Base: `origin/claude/qa-plan-consistency` (PR #6, shared inventory/plan calculation). When PR #6 is merged, merge `main` into your branch (no rebase, no force-push). Everything in cartons; pallets = cartons / cartonCount (register). Deterministic and explainable: every number has a plain-language sv/en reason. Settings live in the browser (localStorage + JSON export/import) like the register in trial mode; keep `order-source.ts` unchanged. No server/DB/OneDrive work. The workbook is the single source: its `Plan` cells ARE the production (what was produced); shortage = orders not covered by stock + Plan (negative Saldo); cartons not produced = the unmet quantity. No production-entry screen. No real workbook data in git.

## 0. Pure domain modules (Back end; all in src/lib, all unit-tested, no UI logic)
- `src/lib/settings-types.ts` (types first, push early):
  - `LineId = 1|2|3|4|5`.
  - `CapacitySettings = { lines: Record<LineId, { shifts: 1|2; palletsPerShift: number | null; shiftOverrides: Record<YYYY-MM-DD, 1|2> }> }`. Defaults: line 1 shifts 1, line 2 shifts 2, lines 3,4 shifts 1, line 5 not capacity-limited. `palletsPerShift` null = not entered (never invent numbers; show "enter capacity").
  - `Adjustment = { id, scope: {type:"product", id:string}|{type:"line", line:LineId}, mode: "percent"|"absolute", value:number, from:YYYY-MM-DD, to:YYYY-MM-DD, reason:string }`.
  - `AppSettings = { capacity: CapacitySettings, adjustments: Adjustment[], shiftMoves: {date, productId, shift:"day"|"evening"}[] , allergenOrderOverrides: {date, line, shift, order:string[]}[] }`; export/import = JSON of AppSettings + register; validators `sanitizeSettings`.
- `capacity.ts`: `shiftsFor(settings, line, date)`; `splitShifts(items, line, shiftCount, palletsPerShift, moves) -> { day: PlanItem[], evening: PlanItem[], usedPallets:{day,evening}, capacityPallets, over: boolean, spare: number }`. Day fills up to capacity ordered by EARLIEST SHORTAGE first (inventory `shortageDate`, ties by larger requirement then article no.); the remainder goes to evening; the group (machine set-up) is the same in both shifts; manual moves win; 1 shift -> everything in `day`, `evening` empty. Over capacity -> `over:true` + warning text key; never silently drops quantity.
- `fillSuggestions(...)`: spare capacity -> list of reserve/extra products from the chosen group (and flexible-free) closest to shortage or below target first; SUGGESTIONS only, with explanation; never added silently.
- `allergen-sequence.ts`: `sequenceByAllergen(items, allergenOf) -> { order, changes, explanation }`: pure; products with the same allergen set (normalised, order-insensitive) consecutive; minimise allergen changes between consecutive products (greedy-by-set is optimal for identical sets; ties stable by earliest shortage); empty allergen = "none" set; suggestion only.
- `lines.ts`: line 5 "Hinkar": any product name containing "hinkar" (case-insensitive) defaults to line 5 (editable in the register; `suggestLine` updated; line 5 is added to `LINES`). Line 5: no group, outside hummus capacity/shifts/groups, never in `needsManualAdd`, ALWAYS in the plan when present in the workbook, own section at the BOTTOM, numbered 5, titled "Hinkar". Quantity = normal calculation (reserve reduces available, whole-pallet rounding) with the planner's Plan shown next to it. The "10 kg hummus is flexible" rule is REMOVED (10 kg hummus follows its register group like any hummus; `flexible` stays as an editable flag but no default).
- `adjustments.ts`: `applyAdjustments(forecastDays, adjustments, product, line) -> { days, applied: {adjustmentId, delta, label}[] }`; percent or absolute (cartons/day over the range), reason in every explanation sentence ("+20% promotion"); removable; used by `forecastDemand` so inventory AND plan both use it (single source).
- `kpi.ts`: from the workbook history (all week sheets, no DB): `computeKpis(sheets, register, settings, {fromDate,toDate,line?}) -> { shortages:{count, byLine, byWeek, rows:[{date,productId,line,unmet}]}, excessDays:{count,byLine,byWeek}, notProducedCartons:{total,byLine,byWeek}, plannedVsRequired:{byWeek,byLine}, utilisation:{byLine,byDate:[{date,line,pallets,capacityPallets|null,pct|null}]}, forecastAccuracy:{byWeek,byLine, mape|wape}, planMatchPct:{byWeek,byLine, overall} }`. forecastAccuracy = same-weekday 4-week average vs actual orders. planMatchPct = % of engine suggestions within ONE PALLET of the planner's Plan. Each metric carries an `explanation`.

## 1. Plan response (trial POST /api/trial/plan and PlanResult), all new fields optional (old runs must load)
```
shifts?: { line: 1|2|3|4|5, count: 1|2, palletsPerShift: number|null,
           day: PlanItem[], evening: PlanItem[], usedPallets:{day:number,evening:number},
           over: boolean, spare: number, fillSuggestions: PlanItem[],
           allergenOrder: { day: string[], evening: string[], changes:{day:number,evening:number}, explanation:string } }[]
lines[5]?  // line 5 "Hinkar" section: items with plannerPlan next to quantity
adjustmentsApplied?: { adjustmentId, productId, label }[]   // also inside item explanation
```
Request additions: `settings` (JSON AppSettings, validated server-side), existing `date`, `groupOverride1/2`, `register`. Server never persists settings; trial = browser.

## 2. API (stateless, settings sent in the body; GET variants read the stored plan run in normal mode)
- `POST /api/settings/validate` {settings} -> 200 {settings} | 422 {errors:[{path,code}]} (shared `sanitizeSettings`).
- `POST /api/kpi` {settings, register?, from, to, line?} + the workbook upload (multipart, like trial plan) -> KPI JSON above. Normal mode: `GET /api/kpi?from&to&line` reads the configured order source.
- `POST /api/trial/plan` returns shifts/line 5/adjustments (above). `POST /api/trial/plan?format=pdf` -> ONE PlayPlan PDF: for each line with 2 shifts a "Day plan" section then a "Kväll plan" section (separate pages), existing PlayPlan layout kept, line 5 "Hinkar" LAST numbered 5, allergen order printed, over-capacity warning printed.
- Adjustment CRUD = pure functions + UI over AppSettings (add/update/remove), export/import with settings; `applyAdjustments` is the only place that mutates forecast.

## 3. Pages (Front end)
- `/capacity` "Capacity & Shifts" / "Kapacitet & skift" (own nav item): per line shifts (1|2), pallets per shift (blank = not entered), per-date override of shifts, over-capacity / spare-capacity summary using the current plan, fill suggestions list (add button = explicit user action).
- `/dashboard` extended: KPI cards + tables from `/api/kpi`: shortages and excess (by product/line/date), planned vs requirement, cartons not produced, line utilisation vs capacity, forecast accuracy, plan match %, trends by week and by line; filters line + date range; sv/en; each figure has its explanation.
- Plan view: Day / Kväll tabs or sections per line, move-to-other-shift control, allergen order shown with a reorder control, over-capacity warning, line 5 "Hinkar" section at the bottom, adjustment badges ("+20% promotion") in explanations.
- Forecast adjustments UI (per product or per line, percent/absolute, date range, reason), removable, exportable with settings (JSON export/import next to the register's).
- Register: line 5 selectable; "hinkar" defaults.

## 4. Tests (QA)
shift split (1 vs 2 shifts, earliest-shortage-first, remainder to evening, same group, manual move), capacity warnings (over, spare, null capacity), fill suggestions (never silent), line 5 detection ("Hinkar 2,5 kg", "hinkar 10 kg", case) + placement (bottom, numbered 5, never in needsManualAdd, always present, Plan next to quantity, outside capacity), the removed 10 kg flexible rule, adjustments (percent, absolute, range, explanation text, removal, export/import), allergen sequencing (property test: minimal changes, same-set consecutive), KPI calculation on a sample workbook (built from the made-up sample, not real data), PDF with both shifts, old runs without new fields, sv/en parity, browser smoke (375px).

## 5. Cartons per pallet (user decision, supersedes earlier wording)
- Register column `cartonCount` = **cartons per pallet**, per product, next to name, article number, allergen and line. Labels: EN "Cartons per pallet", SV "Kartonger per pall". Editable from the keyboard like other cells.
- Validation (client + server, shared `register-validation.ts`): a **positive whole number** (0, negatives, fractions, text rejected: codes `not_whole`, `not_positive`); empty is allowed (= not entered).
- It is the SINGLE source of the pallet size. Rounding of recommended production goes UP to a multiple of this value. The data-derived batch size is no longer used when the cell is filled. Empty -> fall back to the data-derived value, flagged `assumed` ("assumed, confirm"). An explicit `product_params` batchSize setting still wins (existing precedence), but the UI links to the register for the pallet size; no second copy of the number anywhere else.
- Capacity & Shifts converts line capacity pallets -> cartons with the SAME register value per product (`cartons = pallets x cartonCount`); a product without a value uses the assumed fallback, flagged. Hinkar (line 5) products use the same column.
- Other pages (plan, dashboard, capacity) only SHOW the pallet size and link to `/register#row-<id>` for editing.
- Tests: rounding to the register value, fallback + assumed flag, validation (positive whole number), pallet-to-carton capacity conversion, line 5 uses the column.
