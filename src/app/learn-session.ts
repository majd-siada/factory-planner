"use client";
// "Learn from history" in the browser: run after a workbook is read (same worker), keep the result with the other settings
// (settings.learned) and remember what changed on this load for the "What changed" card. No calculation here: the pure functions
// in src/lib/learn.ts do it; this file only wires them to the stores.
import { useSyncExternalStore } from "react";
import { acceptLearned } from "@/lib/learn";
import { DEFAULT_LEARN_SETTINGS, type AcceptKey, type LearnSettings, type LearnSummary, type LearnedStore } from "@/lib/learn-types";
import { learnLocal } from "./local/client";
import { readTrialRegister } from "./register/trial-register";
import { readSettings, writeSettings } from "./settings-store";

const SUMMARY_KEY = "planner.learnSummary.v1";
export interface LearnNote { at: string; summary: LearnSummary; weeksRead: number; failed?: boolean }
const listeners = new Set<() => void>();
let raw: string | null | undefined;
let parsed: LearnNote | null = null;

function readRaw(): LearnNote | null {
  let r: string | null = null;
  try { r = sessionStorage.getItem(SUMMARY_KEY); } catch { /* blocked */ }
  if (r === raw) return parsed;
  raw = r;
  try { parsed = r ? (JSON.parse(r) as LearnNote) : null; } catch { parsed = null; }
  return parsed;
}
function writeNote(n: LearnNote | null) {
  try { if (n) sessionStorage.setItem(SUMMARY_KEY, JSON.stringify(n)); else sessionStorage.removeItem(SUMMARY_KEY); } catch { /* blocked */ }
  raw = undefined;
  listeners.forEach((l) => l());
}
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
/** What changed on the latest load (null = nothing loaded in this tab yet). */
export const useLearnNote = (): LearnNote | null => useSyncExternalStore(subscribe, readRaw, () => null);
export const dismissLearnNote = () => writeNote(null);

export const learnSettingsOf = (store: LearnedStore | undefined): LearnSettings => store?.settings ?? DEFAULT_LEARN_SETTINGS;

/** Learn from the stored workbook and keep the result. Never throws and never blocks the plan: a failure only shows in the card. */
export async function learnAfterLoad(): Promise<void> {
  try {
    const settings = readSettings();
    const r = await learnLocal({ register: readTrialRegister(), settings: settings as never, learnSettings: learnSettingsOf(settings.learned), nowIso: new Date().toISOString() });
    if (!r.ok) { writeNote({ at: new Date().toISOString(), summary: { newProducts: [], stoppedProducts: [], reactivated: [], changed: [] }, weeksRead: 0, failed: true }); return; }
    writeSettings({ ...readSettings(), learned: r.store });
    writeNote({ at: r.store.learnedAt, summary: r.summary, weeksRead: r.store.weeksRead });
  } catch {
    writeNote({ at: new Date().toISOString(), summary: { newProducts: [], stoppedProducts: [], reactivated: [], changed: [] }, weeksRead: 0, failed: true });
  }
}

/** One click: a learned suggestion becomes the user's value (it then wins over everything learned later).
 *  A line's capacity value is also entered in the capacity table (that table is the user's input; no value is computed here). */
export function acceptValue(key: AcceptKey) {
  const s = readSettings();
  if (!s.learned) return;
  const learned = acceptLearned(s.learned, key);
  let capacity = s.capacity;
  if (key.kind === "line") {
    const v = learned.lines.find((l) => l.line === key.line)?.[key.field]?.value;
    if (typeof v === "number") capacity = { ...capacity, lines: { ...capacity.lines, [key.line]: { ...capacity.lines[key.line], ...(key.field === "palletsPerShift" ? { palletsPerShift: v } : { shifts: v === 1 ? (1 as const) : (2 as const) }) } } };
  }
  writeSettings({ ...s, capacity, learned });
}

/** The two learning settings (stored with the learned data; applied at the next load). */
/** Learn again from the workbook kept in this browser (after changing the learning settings). */
export const relearn = learnAfterLoad;

export function setLearnSettings(next: LearnSettings) {
  const s = readSettings();
  if (!s.learned) return;
  writeSettings({ ...s, learned: { ...s.learned, settings: next } });
}
