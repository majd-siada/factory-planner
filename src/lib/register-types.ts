// Contracts for the product register page, production groups and the day picker.
// Types and constants only (no logic), so the browser and the server can import them.
// Everything is counted in cartons (dfp).
import type { Line, PlanItem, ProductRef } from "./planning";
import type { Unit } from "./products";

/** One register row. The key is the article number (`id`). */
export interface RegisterRow {
  id: string; // article number, digits only
  /** Clean name with NO digits (the pack size is in `spec`). The no-digits rule is checked on hand-typed edits only. */
  name: string;
  /** Display-only: the product name as it is on the order sheet, kept when the seeded `name` still has digits. Never validated, never flagged, not editable. */
  sheetName?: string;
  cartonCount?: number; // carton count, non-negative whole number (meaning agreed with the Lead; shown as given)
  allergen?: string;
  /** Strategic reserve in cartons (non-negative). Stored in product_params.reserve: the dashboard and the register share it. */
  reserve?: number;
  /** Production group, e.g. "Small" / "Medium" / "Large". Only used for lines 1 and 2. */
  group?: string;
  /** Flexible products (e.g. 10 kg hummus) are always in the plan and never decide a day's group. */
  flexible?: boolean;
  line?: Line;
  spec?: string;
  brand?: string;
  marking?: string;
  unit?: Unit;
  kgPerCarton?: number;
}
export type RegisterField = keyof RegisterRow;
/** The editable cells (the display-only `sheetName` is not one of them). */
export const REGISTER_FIELDS: readonly Exclude<RegisterField, "sheetName">[] = [
  "id", "name", "cartonCount", "allergen", "reserve", "group", "flexible", "line", "spec", "brand", "marking", "unit", "kgPerCarton",
];

/** Codes returned by validateCell (src/lib/register-validation.ts) and by the register API. */
export type ValidationCode = "required" | "name_digits" | "id_not_digits" | "not_whole" | "negative" | "not_number" | "invalid";

export interface RegisterError {
  id: string;
  field: RegisterField;
  code: ValidationCode;
}

/** GET /api/register */
export interface RegisterResponse {
  rows: RegisterRow[];
  groups: GroupList[];
}
/** The group names known for a line, in first-named order (taken from the rows' `group` values). */
export interface GroupList {
  line: 1 | 2;
  names: string[];
}

/** PUT /api/register { rows } (full replace) and PATCH /api/register/{id} { field, value }:
 *  200 { rows } on success, 422 { errors } with nothing saved. */
export interface RegisterSaveOk {
  rows: RegisterRow[];
}
export interface RegisterSaveError {
  errors: RegisterError[];
}
export interface RegisterPatchBody {
  field: RegisterField;
  value: unknown;
}

// ---------- upload check ----------

/** Fields every product on the plan should have in the register. Group is required for lines 1 and 2 only. */
export const REQUIRED_FIELDS = ["line", "allergen"] as const;
export const GROUP_LINES: readonly (1 | 2)[] = [1, 2];

export const registerRowLink = (id: string) => `/register#row-${id}`;

export interface RegisterFlagUnknown extends ProductRef {
  registerRowLink: string;
}
export interface RegisterFlagIncomplete {
  id: string;
  name: string;
  missing: string[]; // field names: "line" | "allergen" | "group"
  registerRowLink: string;
}
/** compareRegister(products on the sheet, register). A warning only: it never blocks the plan. */
export interface RegisterCheck {
  unknown: RegisterFlagUnknown[]; // on the sheet, not in the register
  incomplete: RegisterFlagIncomplete[]; // in the register, a required field is empty
}

// ---------- production groups ----------

export interface GroupCandidate {
  group: string;
  /** Summed net requirement of the group's products that day (cartons). */
  requirement: number;
}
export interface LineGroupChoice {
  line: 1 | 2;
  chosen: string | null; // null = no group has a requirement (or the line has no groups)
  candidates: GroupCandidate[]; // largest requirement first; ties keep the first named
  overridden: boolean; // the planner picked `chosen` manually
}
/** chooseGroups(items, register, overrides) */
export interface GroupsResult {
  perLine: LineGroupChoice[];
  planItems: PlanItem[]; // the items that go on the plan
  needsManualAdd: PlanItem[]; // other-group products with a requirement: never added silently
}
export interface GroupOverrides {
  1?: string;
  2?: string;
}

// ---------- plan response (all new fields OPTIONAL so stored runs still load) ----------

export interface PlanExtras {
  date?: string; // plan date YYYY-MM-DD
  weekday?: number; // 0 = Sunday ... 6 = Saturday
  sheet?: { name: string; found: boolean };
  registerCheck?: RegisterCheck;
  groups?: LineGroupChoice[];
  needsManualAdd?: PlanItem[];
}

/** Request fields added to POST /api/trial/plan (existing `date` / `weekday` stay). */
export interface PlanRequestExtras {
  groupOverride1?: string;
  groupOverride2?: string;
}
