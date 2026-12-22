import type { ReactNode } from "react";

/** A small card for the side column: eyebrow + title, body, optional link/footer. Tone tints the left edge. */
export function SideCard({ eyebrow, title, tone = "neutral", children }: { eyebrow?: string; title?: string; tone?: "neutral" | "warn" | "ok"; children: ReactNode }) {
  return (
    <section className={`side-card side-${tone}`}>
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      {title && <h3>{title}</h3>}
      {children}
    </section>
  );
}
