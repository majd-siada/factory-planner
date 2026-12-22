import type { ReactNode } from "react";

/** A small card for the side column: eyebrow + title, body, optional link/footer. Tone tints the left edge. */
export function SideCard({ eyebrow, title, tone = "neutral", chip = false, children }: { eyebrow?: string; title?: string; tone?: "neutral" | "warn" | "ok"; chip?: boolean; children: ReactNode }) {
  return (
    <section className={`side-card side-${tone}`}>
      {eyebrow && (chip ? <p className={`eyebrow-chip eyebrow-${tone}`}>{eyebrow}</p> : <p className="eyebrow">{eyebrow}</p>)}
      {title && <h2>{title}</h2>}
      {children}
    </section>
  );
}
