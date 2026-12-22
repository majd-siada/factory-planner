import type { ReactNode } from "react";

export type KpiTone = "healthy" | "risk" | "neutral";
/** Icon chip, label, big number with unit and a small coloured caption. */
export function KpiTile({ icon, label, value, unit, caption, tone = "neutral", tint }: { tint?: "orange" | "blue" | "green" | "purple"; icon: ReactNode; label: string; value: ReactNode; unit?: string; caption?: ReactNode; tone?: KpiTone }) {
  return (
    <div className={`kpi-tile kpi-${tone}`}>
      <div className="kpi-head">
        <span className={`kpi-icon${tint ? ` tint-${tint}` : ""}`}>{icon}</span>
        <span className="kpi-label">{label}</span>
      </div>
      <p className="kpi-value">
        {value}
        {unit && <span className="kpi-unit"> {unit}</span>}
      </p>
      {caption && <p className="kpi-caption">{caption}</p>}
    </div>
  );
}
