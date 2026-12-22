"use client";
// Normal mode: the server's stored plan knows nothing about the browser's settings (capacity,
// shift moves, allergen order, forecast adjustments). This asks POST /api/plan for the same plan
// WITH those settings and shows the Day / Kväll sections with the move and reorder controls.
import { useEffect, useMemo, useState } from "react";
import type { TrialLabels } from "@/lib/i18n";
import type { LineShifts, PlanPpicExtras } from "@/lib/settings-types";
import { ShiftPlan } from "./shift-plan";
import { useSettings } from "./settings-store";
import { LAST_SHIFTS_KEY } from "./shift-keys";

export function LivePlan({ tr, lang, date, initial }: { tr: TrialLabels; lang: string; date: string; initial: LineShifts[] }) {
  const [settings, setSettings] = useSettings();
  const [shifts, setShifts] = useState<LineShifts[]>(initial);
  const [applied, setApplied] = useState<PlanPpicExtras["adjustmentsApplied"]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const key = useMemo(() => JSON.stringify(settings), [settings]);

  useEffect(() => {
    const ctrl = new AbortController();
    setBusy(true);
    fetch("/api/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date, lang, settings: JSON.parse(key) }), signal: ctrl.signal })
      .then(async (res) => {
        if (!res.ok) { setError(true); return; }
        const plan = (await res.json()) as PlanPpicExtras;
        setError(false);
        if (plan.shifts) {
          setShifts(plan.shifts);
          try { sessionStorage.setItem(LAST_SHIFTS_KEY, JSON.stringify({ date, shifts: plan.shifts })); } catch { /* ignore */ }
        }
        setApplied(plan.adjustmentsApplied ?? []);
      })
      .catch(() => { if (!ctrl.signal.aborted) setError(true); })
      .finally(() => { if (!ctrl.signal.aborted) setBusy(false); });
    return () => ctrl.abort();
  }, [key, date, lang]);

  const badges: Record<string, string[]> = {};
  for (const a of applied ?? []) (badges[a.productId] ??= []).push(a.label);

  return (
    <>
      {error && <div className="alert warn" role="status">{tr.uploadErrors.unreadable}</div>}
      <ShiftPlan
        shifts={shifts}
        labels={tr}
        busy={busy}
        badges={badges}
        onMove={(item, to) => setSettings({ ...settings, shiftMoves: [...settings.shiftMoves.filter((m) => !(m.date === date && m.productId === item.id)), { date, productId: item.id, shift: to }] })}
        onRemove={(item) => setSettings({ ...settings, shiftMoves: settings.shiftMoves.filter((m) => !(m.date === date && m.productId === item.id)) })}
        onReorder={(line, shift, order) => setSettings({ ...settings, allergenOrderOverrides: [...settings.allergenOrderOverrides.filter((o) => !(o.date === date && o.line === line && o.shift === shift)), { date, line, shift, order }] })}
      />
    </>
  );
}
