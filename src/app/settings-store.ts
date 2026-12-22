"use client";
// The browser keeps the PPIC settings (capacity, forecast adjustments, shift moves, allergen order)
// in localStorage. The server never stores them: they are sent with each plan/KPI request and
// validated there (POST /api/settings/validate, sanitizeSettings).
import { useSyncExternalStore } from "react";
import type { LearnedStore } from "@/lib/learn-types";
import { DEFAULT_SETTINGS, LINE_IDS, type AppSettings, type LineCapacity, type LineId } from "@/lib/settings-types";

export const SETTINGS_KEY = "planner.settings.v1";
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: AppSettings } | null = null;
// The latest value written in this tab. It stays authoritative even when localStorage is blocked or full.
let memory: AppSettings | null = null;

/** Fill in anything missing so the UI never meets undefined; values are validated by the server. */
export function normalizeSettings(input: unknown): AppSettings {
  const o = (input && typeof input === "object" ? input : {}) as Partial<AppSettings>;
  const lines = {} as Record<LineId, LineCapacity>;
  for (const id of LINE_IDS) {
    const src = (o.capacity?.lines as Partial<Record<LineId, Partial<LineCapacity>>> | undefined)?.[id] ?? {};
    const def = DEFAULT_SETTINGS.capacity.lines[id];
    lines[id] = {
      shifts: src.shifts === 1 || src.shifts === 2 ? src.shifts : def.shifts,
      palletsPerShift: typeof src.palletsPerShift === "number" && src.palletsPerShift > 0 ? src.palletsPerShift : null, // a stored 0 or negative value counts as not entered
      shiftOverrides: src.shiftOverrides && typeof src.shiftOverrides === "object" ? src.shiftOverrides : {},
    };
  }
  const l = o.learned as Partial<LearnedStore> | undefined;
  const learned = l && l.version === 1 && Array.isArray(l.products) && Array.isArray(l.lines) ? (l as LearnedStore) : undefined; // validated again by sanitizeSettings
  return {
    ...(learned ? { learned } : {}),
    capacity: { lines },
    adjustments: Array.isArray(o.adjustments) ? o.adjustments : [],
    shiftMoves: Array.isArray(o.shiftMoves) ? o.shiftMoves : [],
    allergenOrderOverrides: Array.isArray(o.allergenOrderOverrides) ? o.allergenOrderOverrides : [],
    finalQuantities: Array.isArray(o.finalQuantities) ? o.finalQuantities : [],
  };
}

function read(): AppSettings {
  if (memory) return memory;
  let raw: string | null = null;
  try { raw = localStorage.getItem(SETTINGS_KEY); } catch { /* storage blocked */ }
  if (cache && cache.raw === raw) return cache.value;
  let value = normalizeSettings(undefined);
  try { if (raw) value = normalizeSettings(JSON.parse(raw)); } catch { /* unreadable: defaults */ }
  cache = { raw, value };
  return value;
}

export function readSettings(): AppSettings { return read(); }

export function writeSettings(next: AppSettings) {
  const raw = JSON.stringify(next);
  memory = next;
  try { localStorage.setItem(SETTINGS_KEY, raw); } catch { /* storage blocked or full: the in-memory value stays */ }
  cache = { raw, value: next };
  listeners.forEach((l) => l());
}

const onStorage = () => { memory = null; cache = null; listeners.forEach((l) => l()); }; // another tab changed the settings
const subscribe = (cb: () => void) => { listeners.add(cb); window.addEventListener("storage", onStorage); return () => { listeners.delete(cb); window.removeEventListener("storage", onStorage); }; };
const SERVER: AppSettings = normalizeSettings(undefined);

/** Current settings; defaults during server rendering, the saved ones in the browser. */
export function useSettings(): [AppSettings, (next: AppSettings) => void] {
  const s = useSyncExternalStore(subscribe, read, () => SERVER);
  return [s, writeSettings];
}
