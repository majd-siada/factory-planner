import type { ReactNode } from "react";

/** The shared table look: light-grey header row, dividers, group header rows, selected row. A scrolling card, so phones never overflow. */
export function DataTable({ caption, suffix, children, className = "" }: { caption: string; suffix: string; children: ReactNode; className?: string }) {
  return (
    <div className="table-card table-scroll" role="region" aria-label={`${caption} – ${suffix}`} tabIndex={0}>
      <table className={`dt ${className}`.trim()}>
        <caption className="sr-only">{caption}</caption>
        {children}
      </table>
    </div>
  );
}

/** A group header row inside a <tbody>: group name, product count, machine set-up. */
export function GroupRow({ colSpan, name, count, setup }: { colSpan: number; name: string; count: string; setup?: string }) {
  return (
    <tr className="group-row">
      <th scope="rowgroup" colSpan={colSpan}>
        <span className="group-name">{name}</span>
        <span className="group-meta">{count}</span>
        {setup && <span className="group-setup">{setup}</span>}
      </th>
    </tr>
  );
}
