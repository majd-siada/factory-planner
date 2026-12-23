"use client";
// A polite live status line for the local engine ("Reading workbook…", "Making the plan…").
import { useEffect, useState } from "react";
import { useProgress } from "../local/progress";

export interface ProgressLabels { reading: string; learning: string; outlook: string; planning: string; kpi: string; pdf: string }

export function ProgressStatus({ labels }: { labels: ProgressLabels }) {
  const p = useProgress();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (!p) return; const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, [p]);
  const text = !p ? "" : p.phase === "read" ? labels.reading.replace("{name}", p.fileName ?? "").replace("{s}", String(Math.max(0, Math.round((now - p.startedAt) / 1000)))) : p.phase === "learn" ? labels.learning : p.phase === "outlook" ? labels.outlook : p.phase === "plan" ? labels.planning : p.phase === "kpi" ? labels.kpi : labels.pdf;
  return (
    <div role="status" aria-live="polite" className={p ? "progress-status" : "sr-only"}>
      {p && <progress className="progress-bar" aria-label={text} aria-busy="true" />}
      {text}
    </div>
  );
}
