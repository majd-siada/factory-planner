"use client";
// JSON export/import of the browser-kept PPIC settings. Shown next to the register's own export.
import { useState } from "react";
import type { TrialLabels } from "@/lib/i18n";
import { normalizeSettings, readSettings, writeSettings } from "./settings-store";

export function SettingsIo({ tr }: { tr: TrialLabels }) {
  const [failed, setFailed] = useState(false);

  function exportSettings() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(readSettings(), null, 2)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: "installningar.json" }).click();
    URL.revokeObjectURL(url);
  }

  async function importSettings(file: File | undefined) {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      // The server is the validator: reject the file if it says the settings are invalid.
      const res = await fetch("/api/settings/validate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settings: normalizeSettings(parsed) }) });
      if (!res.ok) throw new Error("invalid");
      const { settings } = (await res.json()) as { settings: unknown };
      writeSettings(normalizeSettings(settings));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }

  return (
    <div className="actions register-actions">
      <button type="button" className="button secondary" onClick={exportSettings}>{tr.setExport}</button>
      <label className="button secondary">
        {tr.setImport}
        <input type="file" accept=".json,application/json" className="visually-hidden" onChange={(e) => void importSettings(e.target.files?.[0])} />
      </label>
      {failed && <p className="alert error" role="alert">{tr.setImportFailed}</p>}
    </div>
  );
}
