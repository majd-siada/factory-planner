// The plan run shape, kept apart from db.ts so browser-safe code (plan-engine, pdf, plan-response) does not import the database.
import type { PlanResult } from "./planning";

export interface PlanRun {
  id: number;
  createdAt: string;
  planDate: string;
  trigger: "manual" | "scheduled";
  status: "ok" | "error";
  error: string | null;
  sourceLabel: string | null;
  sourceVersion: string | null;
  result: PlanResult | null;
}
