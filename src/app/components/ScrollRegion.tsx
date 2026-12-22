import type { ReactNode } from "react";

/** A horizontally scrollable container that keyboard users can reach and screen readers can name. */
export function ScrollRegion({ label, suffix, className = "table-scroll", children }: { label: string; suffix: string; className?: string; children: ReactNode }) {
  // The suffix keeps the name different from the heading of the section around it (unique landmark names).
  return <div className={className} role="region" aria-label={`${label} – ${suffix}`} tabIndex={0}>{children}</div>;
}
