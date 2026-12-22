"use client";
// Accessible tabs (WAI-ARIA tablist): arrow keys move, Home/End jump. Controlled.
import { useRef, type ReactNode } from "react";

export interface TabDef { id: string; label: string }

export function Tabs({ tabs, active, onChange, label, idPrefix = "tab", children }: { tabs: TabDef[]; active: string; onChange: (id: string) => void; label: string; idPrefix?: string; children?: ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  function key(e: React.KeyboardEvent, i: number) {
    let n = -1;
    if (e.key === "ArrowRight") n = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") n = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = tabs.length - 1;
    if (n < 0) return;
    e.preventDefault();
    onChange(tabs[n].id);
    list.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[n]?.focus();
  }
  return (
    <>
      <div className="tabs" role="tablist" aria-label={label} ref={list}>
        {tabs.map((t, i) => (
          <button
            key={t.id} type="button" role="tab" id={`${idPrefix}-${t.id}`}
            aria-selected={t.id === active} aria-controls={`${idPrefix}-panel`} tabIndex={t.id === active ? 0 : -1}
            className={`tab${t.id === active ? " active" : ""}`}
            onClick={() => onChange(t.id)} onKeyDown={(e) => key(e, i)}
          >{t.label}</button>
        ))}
      </div>
      <div role="tabpanel" id={`${idPrefix}-panel`} aria-labelledby={`${idPrefix}-${active}`} tabIndex={0}>{children}</div>
    </>
  );
}
