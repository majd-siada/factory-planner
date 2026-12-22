"use client";
// Key figures for the Overview: POST /api/kpi with the stored workbook (trial) or the server's order source (normal mode).
import { useEffect, useState } from "react";
import type { TrialLabels } from "@/lib/i18n";
import type { KpiResult } from "@/lib/settings-types";
import { readTrialRegister } from "./register/trial-register";
import { runLocal } from "./local/client";
import { hasStoredFile } from "./plan-session";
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
      if (trial) {
        // Trial: the key figures are calculated in the browser from the stored workbook (nothing is uploaded).
        if (!(await hasStoredFile())) { setBusy(false); return; }
        try {
          const r = await runLocal<KpiResult>("kpi", { fields: {}, register: readTrialRegister(), settings: readSettings(), lang: lang === "en" ? "en" : "sv", query: { from, to } });
          if (stop) return;
          if (r.ok) setKpi(r.value); else setError(tr.uploadErrors.unreadable);
        } catch { if (!stop) setError(tr.uploadErrors.unreadable); }
        if (!stop) setBusy(false);
        return;
      }
      const data = new FormData();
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
