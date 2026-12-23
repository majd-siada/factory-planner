"use client";
// What the local engine is doing right now ("Reading workbook…", "Planning…"), shown in a role=status line.
import { useSyncExternalStore } from "react";

export type Progress = { phase: "read" | "learn" | "outlook" | "plan" | "kpi" | "pdf"; fileName?: string; startedAt: number } | null;
let current: Progress = null;
const listeners = new Set<() => void>();

export function setProgress(p: Progress) {
  current = p;
  listeners.forEach((l) => l());
}
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
export const useProgress = (): Progress => useSyncExternalStore(subscribe, () => current, () => null);
