// The plan as the browser receives it (POST /api/trial/plan and POST /api/plan answer with the same JSON).
import type { Line, PlanItem, Problem, ProductRef } from "@/lib/planning";
import type { PlanExtras } from "@/lib/register-types";
import type { PlanPpicExtras } from "@/lib/settings-types";

export interface PlanResponse extends PlanExtras, PlanPpicExtras {
  title: string;
  week: number;
  lines: { line: Line; items: PlanItem[] }[];
  totalCartons: number;
  problems: string[];
  problemsDetail?: Problem[]; // same order and length as `problems`
  ruleText: string;
  products: ProductRef[];
}

export interface PlanFailure { message: string; link?: "/capacity" | "/register" }
