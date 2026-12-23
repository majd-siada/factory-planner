"use client";
// A small spreadsheet-style grid. Every cell is a real <input>, so browsers and
// screen readers already know how to edit it. On top of that:
//   Arrow Up/Down  move to the same column in the next/previous row
//   Arrow Left/Right  move to the next/previous cell when the caret is at the edge
//   Enter  commit and move down      Esc  undo the edit made in this cell
//   Tab / Shift+Tab  normal browser order
import { useRef } from "react";

export interface GridColumn {
  key: string;
  label: string;
  kind: "text" | "number" | "checkbox";
  width?: string;
  list?: string[]; // suggested values (datalist)
  align?: "num";
  readOnly?: boolean;
}

export interface GridRow {
  id: string;
  rowLabel: string; // accessible name of the row, e.g. the product name
  values: Record<string, string | number | boolean | undefined>;
  placeholders?: Record<string, string>; // the learned suggestion shown in an empty cell (assumed, confirm)
}

export function DataGrid({ columns, rows, errors, onChange, onCommit, caption, suffix, footer, idPrefix }: {
  columns: GridColumn[];
  rows: GridRow[];
  errors: Record<string, string>; // key = `${rowId}:${columnKey}`
  onChange: (rowId: string, key: string, value: string | boolean) => void;
  onCommit?: (rowId: string, key: string) => void; // the cell lost focus
  caption: string;
  suffix: string;
  footer?: Record<string, string | number>; // totals row, by column key
  idPrefix: string;
}) {
  const grid = useRef<HTMLTableElement>(null);
  const original = useRef<string | boolean | undefined>(undefined);

  function cell(r: number, c: number): HTMLInputElement | null {
    return grid.current?.querySelector<HTMLInputElement>(`[data-r="${r}"][data-c="${c}"]`) ?? null;
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>, r: number, c: number, row: GridRow, col: GridColumn) {
    const el = e.currentTarget;
    const move = (nr: number, nc: number) => {
      const t = cell(nr, nc);
      if (t) { e.preventDefault(); t.focus(); if (t.type !== "checkbox") t.select(); }
    };
    const textual = col.kind !== "checkbox";
    switch (e.key) {
      case "ArrowDown": return move(r + 1, c);
      case "ArrowUp": return move(r - 1, c);
      case "Enter": return move(r + 1, c);
      case "ArrowLeft": if (!textual || (el.selectionStart === 0 && el.selectionEnd === 0) || el.type === "number") return move(r, c - 1); return;
      case "ArrowRight": if (!textual || (el.selectionStart === el.value.length && el.selectionEnd === el.value.length) || el.type === "number") return move(r, c + 1); return;
      case "Escape": {
        const was = original.current;
        if (was !== undefined) { onChange(row.id, col.key, was); e.preventDefault(); }
        return;
      }
    }
  }

  return (
    <div className="table-scroll grid-wrap" role="region" aria-label={`${caption} – ${suffix}`} tabIndex={0}>
      <table ref={grid} className="register data-grid" role="grid" aria-label={caption}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => <th key={c.key} scope="col" style={{ minWidth: c.width }}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={row.id} id={`row-${row.id}`}>
              {columns.map((col, c) => {
                const v = row.values[col.key];
                const err = errors[`${row.id}:${col.key}`];
                const errId = `${idPrefix}-${row.id}-${col.key}-err`;
                const label = `${col.label}: ${row.rowLabel}`;
                return (
                  <td key={col.key} className={err ? "cell-error" : undefined}>
                    <input
                      data-r={r}
                      data-c={c}
                      data-col={col.key}
                      aria-label={label}
                      placeholder={row.placeholders?.[col.key]}
                      readOnly={col.readOnly}
                      aria-invalid={err ? true : undefined}
                      aria-describedby={err ? errId : undefined}
                      type={col.kind === "checkbox" ? "checkbox" : col.kind === "number" ? "number" : "text"}
                      inputMode={col.kind === "number" ? "decimal" : undefined}
                      step={col.kind === "number" ? "any" : undefined}
                      list={col.list ? `${idPrefix}-list-${col.key}` : undefined}
                      className={col.align === "num" ? "num-input" : undefined}
                      {...(col.kind === "checkbox" ? { checked: v === true } : { value: v === undefined ? "" : String(v) })}
                      onFocus={() => { original.current = col.kind === "checkbox" ? v === true : v === undefined ? "" : String(v); }}
                      onChange={(e) => onChange(row.id, col.key, col.kind === "checkbox" ? e.target.checked : e.target.value)}
                      onBlur={() => onCommit?.(row.id, col.key)}
                      onKeyDown={(e) => onKeyDown(e, r, c, row, col)}
                    />
                    {err && <span id={errId} className="cell-msg small" role="alert">{err}</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        {footer && (
          <tfoot>
            <tr>
              {columns.map((c, i) => <td key={c.key} className={c.align === "num" ? "num" : undefined}>{i === 0 ? <strong>{footer[c.key]}</strong> : footer[c.key]}</td>)}
            </tr>
          </tfoot>
        )}
      </table>
      {columns.filter((c) => c.list).map((c) => (
        <datalist key={c.key} id={`${idPrefix}-list-${c.key}`}>{c.list!.map((o) => <option key={o} value={o} />)}</datalist>
      ))}
    </div>
  );
}
