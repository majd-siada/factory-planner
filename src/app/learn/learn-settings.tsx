"use client";
// The two learning settings (inactive after N weeks, minimum observations) and "Learn again".
import { useState } from "react";
import type { TrialLabels } from "@/lib/i18n";
import { MAX_LEARN_WEEKS } from "@/lib/learn-types";
import { learnSettingsOf, relearn, setLearnSettings } from "../learn-session";
import { useSettings } from "../settings-store";
import { fill } from "./learned-parts";

const RANGE = { inactive: [1, MAX_LEARN_WEEKS], events: [1, 100] } as const;

export function LearnSettingsCard({ tr }: { tr: TrialLabels }) {
  const [settings] = useSettings();
  const learned = settings.learned;
  const cur = learnSettingsOf(learned);
  const [draft, setDraft] = useState<{ inactive?: string; events?: string }>({});
  const [busy, setBusy] = useState(false);

  const parse = (raw: string | undefined, [min, max]: readonly [number, number]) => {
    if (raw === undefined) return { ok: true as const, value: undefined };
    const n = Number(raw);
    return Number.isInteger(n) && n >= min && n <= max ? { ok: true as const, value: n } : { ok: false as const };
  };
  const bad = { inactive: !parse(draft.inactive, RANGE.inactive).ok, events: !parse(draft.events, RANGE.events).ok };
  const commit = (key: "inactive" | "events") => {
    const r = parse(draft[key], RANGE[key]);
    if (!r.ok || r.value === undefined) return;
    setLearnSettings(key === "inactive" ? { ...cur, inactiveAfterWeeks: r.value } : { ...cur, minEventsReliable: r.value });
  };
  const field = (key: "inactive" | "events", label: string, value: number) => (
    <label className="lh-field">
      {label}
      <input type="number" inputMode="numeric" min={RANGE[key][0]} max={RANGE[key][1]} step={1} disabled={!learned}
        value={draft[key] ?? String(value)} aria-invalid={bad[key] ? true : undefined} aria-describedby={bad[key] ? `lh-err-${key}` : undefined}
        onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))} onBlur={() => commit(key)} />
      {bad[key] && <span id={`lh-err-${key}`} className="cell-msg" role="alert">{fill(tr.lhRange, { min: RANGE[key][0], max: RANGE[key][1] })}</span>}
    </label>
  );
  return (
    <div className="lh-settings" role="group" aria-label={tr.lhSettingsTitle}>
      <h3>{tr.lhSettingsTitle}</h3>
      <div className="lh-settings-row">
        {field("inactive", tr.lhInactiveAfter, cur.inactiveAfterWeeks)}
        {field("events", tr.lhMinEvents, cur.minEventsReliable)}
        <button type="button" className="button secondary" disabled={!learned || busy || bad.inactive || bad.events}
          onClick={() => { setBusy(true); void relearn().finally(() => { setBusy(false); setDraft({}); }); }}>{tr.lhRelearn}</button>
      </div>
      <p className="muted small">{learned ? tr.lhSettingsNote : tr.lhSettingsNeedsFile}</p>
    </div>
  );
}
