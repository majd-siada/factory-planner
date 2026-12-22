"use client";
// Forecast adjustments: add / remove. Stored with the other settings in this browser and sent with
// every plan request; the engine applies them (applyAdjustments), the UI never changes a forecast.
import { useState } from "react";
import type { TrialLabels } from "@/lib/i18n";
import { LINE_IDS, type Adjustment, type LineId } from "@/lib/settings-types";
import { useSettings } from "../settings-store";
import { sanitizeSettings } from "@/lib/settings-validation";
import { describeSettingsErrors } from "../settings-errors";

export function adjustmentLabel(a: Adjustment, tr: TrialLabels): string {
  const v = a.mode === "percent" ? `${a.value > 0 ? "+" : ""}${a.value}%` : `${a.value > 0 ? "+" : ""}${a.value} / ${tr.adjModeAbsolute.toLowerCase()}`;
  return `${v} ${a.reason}`;
}

export function AdjustmentsEditor({ tr }: { tr: TrialLabels }) {
  const [settings, setSettings] = useSettings();
  const [scopeType, setScopeType] = useState<"product" | "line">("product");
  const [productId, setProductId] = useState("");
  const [line, setLine] = useState<LineId>(1);
  const [mode, setMode] = useState<"percent" | "absolute">("percent");
  const [value, setValue] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [serverMsg, setServerMsg] = useState<string | null>(null);

  function add(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(value.replace(",", "."));
    // Light checks only; the server validates everything again (POST /api/settings/validate).
    if ((scopeType === "product" && !/^\d+$/.test(productId.trim())) || value.trim() === "" || !Number.isFinite(n) || !from || !to || from > to || !reason.trim()) {
      setInvalid(true);
      return;
    }
    const adj: Adjustment = {
      id: `adj-${Date.now().toString(36)}`,
      scope: scopeType === "product" ? { type: "product", id: productId.trim() } : { type: "line", line },
      mode, value: n, from, to, reason: reason.trim(),
    };
    const next = { ...settings, adjustments: [...settings.adjustments, adj] };
    const { errors } = sanitizeSettings(next); // the server's rules (e.g. percent between -100 and 1000)
    if (errors.length > 0) { setInvalid(false); setServerMsg(describeSettingsErrors(errors, tr)); return; }
    setServerMsg(null);
    setSettings(next);
    setInvalid(false);
    setValue(""); setReason("");
  }

  return (
    <section className="card" aria-labelledby="adj">
      <h2 id="adj">{tr.adjTitle}</h2>
      <p className="muted small">{tr.adjIntro}</p>
      {settings.adjustments.length === 0 ? <p className="muted">{tr.adjNone}</p> : (
        <ul className="plain-list">
          {settings.adjustments.map((a) => (
            <li key={a.id}>
              <span className="badge adjustment">{adjustmentLabel(a, tr)}</span>{" "}
              <span className="small">
                {a.scope.type === "product" ? `${tr.adjScopeProduct}: ${a.scope.id}` : `${tr.line} ${a.scope.line} – ${tr.lineNames[a.scope.line]}`} · {a.from} → {a.to}
              </span>{" "}
              <button type="button" className="secondary" onClick={() => setSettings({ ...settings, adjustments: settings.adjustments.filter((x) => x.id !== a.id) })}>
                {tr.adjRemove}<span className="sr-only"> {adjustmentLabel(a, tr)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="adj-form">
        <label>
          {tr.adjScope}
          <select value={scopeType} onChange={(e) => setScopeType(e.target.value as "product" | "line")}>
            <option value="product">{tr.adjScopeProduct}</option>
            <option value="line">{tr.adjScopeLine}</option>
          </select>
        </label>
        {scopeType === "product" ? (
          <label>{tr.adjScopeProduct}<input value={productId} inputMode="numeric" onChange={(e) => setProductId(e.target.value)} /></label>
        ) : (
          <label>
            {tr.adjScopeLine}
            <select value={line} onChange={(e) => setLine(Number(e.target.value) as LineId)}>
              {LINE_IDS.map((l) => <option key={l} value={l}>{l} – {tr.lineNames[l]}</option>)}
            </select>
          </label>
        )}
        <label>
          {tr.adjMode}
          <select value={mode} onChange={(e) => setMode(e.target.value as "percent" | "absolute")}>
            <option value="percent">{tr.adjModePercent}</option>
            <option value="absolute">{tr.adjModeAbsolute}</option>
          </select>
        </label>
        <label>{tr.adjValue}<input type="number" step="any" value={value} onChange={(e) => setValue(e.target.value)} /></label>
        <label>{tr.adjFrom}<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>{tr.adjTo}<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label>{tr.adjReason}<input value={reason} maxLength={60} onChange={(e) => setReason(e.target.value)} /></label>
        <button type="submit">{tr.adjAdd}</button>
        {invalid && <p className="alert error" role="alert">{tr.adjInvalid}</p>}
        {serverMsg && <p className="alert error" role="alert">{serverMsg}</p>}
      </form>
    </section>
  );
}
