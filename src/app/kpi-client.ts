"use client";
// Key figures for the Overview: POST /api/kpi with the stored workbook (trial) or the server's order source (normal mode).
import { useEffect, useState } from "react";
import type { TrialLabels } from "@/lib/i18n";
import type { KpiResult } from "@/lib/settings-types";
import { loadFile } from "./plan-session";
import { readTrialRegister } from "./register/trial-register";
import { readSettings, useSettings } from "./settings-store";

export function useKpis({ trial, lang, from, to, enabled, tr }: { trial: boolean; lang: string; from: string; to: string; enabled: boolean; tr: TrialLabels }) {
  const [kpi, setKpi] = useState<KpiResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [settings] = useSettings();
  const settingsKey = JSON.stringify(settings);

  useEffect(() => {
    if (!enabled || !from || !to) return;
    let stop = false;
    (async () => {
      setBusy(true); setError(null);
      const data = new FormData();
      if (trial) {
        const f = await loadFile();
        if (!f) { setBusy(false); return; }
        data.set("file", f);
        data.set("register", JSON.stringify(readTrialRegister()));
      }
      data.set("from", from); data.set("to", to); data.set("lang", lang);
      data.set("settings", JSON.stringify(readSettings()));
      try {
        const res = await fetch("/api/kpi", { method: "POST", body: data });
        if (stop) return;
        if (res.ok) setKpi((await res.json()) as KpiResult); else setError(tr.uploadErrors.unreadable);
      } catch { if (!stop) setError(tr.uploadErrors.unreadable); }
      if (!stop) setBusy(false);
    })();
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trial, lang, from, to, enabled, settingsKey]);

  return { kpi, error, busy };
}
