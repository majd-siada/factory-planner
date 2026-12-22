// Production lines. Line 5 "Hinkar" (buckets) is standalone: no group, outside the hummus capacity/shifts/groups,
// never in needsManualAdd, ALWAYS on the plan when it is on the workbook, in its own section at the bottom.
// Pure.

/** The Hinkar line. */
export const HINKAR_LINE = 5;
export const HINKAR_TITLE = "Hinkar";

/** A product whose name contains "hinkar" (any case) defaults to line 5 (editable in the register). */
export function isHinkarName(name: string): boolean {
  return /hinkar/i.test(name);
}

/** Lines that run in production groups (machine set-ups): only hummus (1) and falafel (2). */
export const GROUPED_LINES: readonly number[] = [1, 2];

/** Lines the capacity and shift split applies to: everything except Hinkar. */
export const isCapacityLine = (line: number): boolean => line !== HINKAR_LINE;
