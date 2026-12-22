import type { ReactNode } from "react";

/** Eyebrow (teal caps), big title, one-line subtitle and a status chip on the right. */
export function PageHeader({ eyebrow, title, subtitle, status, actions }: { eyebrow: string; title: string; subtitle?: string; status?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div className="page-header-text">
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        {subtitle && <p className="subtitle">{subtitle}</p>}
      </div>
      {(status || actions) && (
        <div className="page-header-side">
          {status}
          {actions}
        </div>
      )}
    </header>
  );
}
