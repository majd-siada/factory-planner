"use client";
// Manual column mapping: shown ONLY when the plan says a header column is missing (problemsDetail
// has header_missing). The sheet's header cells are read in the browser from the stored workbook;
// the choice is sent as `columnMap` (per field, used only where automatic detection found nothing).
import { useEffect, useState } from "react";
import type { TrialLabels } from "@/lib/i18n";
import { loadFile } from "../plan-session";

type Field = "id" | "name" | "stock";
const FIELD_OF: Record<string, Field> = { Artikelnr: "id", Artikel: "name", "Inv. Jeeves": "stock" };
export interface Candidate { label: string; value: string | number }

/** Header-looking cells of the first rows of one sheet: text cells, with their 0-based column index. */
async function readCandidates(sheet: string): Promise<Candidate[]> {
  const file = await loadFile();
  if (!file) return [];
  const { default: readXlsxFile } = await import("read-excel-file/browser");
  const sheets = await readXlsxFile(file);
  const rows = (sheets.find((s) => s.sheet === sheet) ?? sheets[0])?.data ?? [];
  // Only the header row is offered (never the data cells below it): the row that holds the known headers,
  // else the first row with the most text cells.
  const KNOWN = [/^artikelnr/i, /^artikel$/i, /^inv\.?\s*jeeves/i];
  const top = rows.slice(0, 12);
  let headerIdx = top.findIndex((r) => r.some((c) => typeof c === "string" && KNOWN.some((k) => k.test(c.trim()))));
  if (headerIdx < 0) {
    const counts = top.map((r) => r.filter((c) => typeof c === "string" && c.trim()).length);
    headerIdx = Math.max(0, counts.indexOf(Math.max(...counts)));
  }
  const seen = new Set<string>();
  const out: Candidate[] = [];
  (top[headerIdx] ?? []).forEach((cell, col) => {
    const text = typeof cell === "string" ? cell.trim() : "";
    if (!text || text.length > 60 || seen.has(text.toLowerCase())) return;
    seen.add(text.toLowerCase());
    out.push({ label: text, value: col });
  });
  return out.slice(0, 150);
}

export function ColumnMapper({ missing, sheet, tr, busy, onApply }: { missing: string[]; sheet: string; tr: TrialLabels; busy: boolean; onApply: (map: Partial<Record<Field, string | number>>) => void }) {
  const fields = missing.map((c) => FIELD_OF[c]).filter((f): f is Field => !!f);
  const [cands, setCands] = useState<Candidate[] | null>(null);
  const [choice, setChoice] = useState<Partial<Record<Field, string>>>({});
  const [needAll, setNeedAll] = useState(false);
  useEffect(() => { void readCandidates(sheet).then(setCands).catch(() => setCands([])); }, [sheet]);
  if (fields.length === 0) return null;

  function apply() {
    const map: Partial<Record<Field, string | number>> = {};
    for (const f of fields) {
      const v = choice[f];
      if (v === undefined || v === "") { setNeedAll(true); return; }
      map[f] = Number(v); // the column index of the chosen header cell
    }
    setNeedAll(false);
    onApply(map);
  }

  return (
    <section className="mapper" aria-labelledby="mapper-title">
      <h3 id="mapper-title">{tr.wbMapTitle}</h3>
      <p className="muted small">{tr.wbMapIntro}</p>
      {cands === null ? <p className="muted small" role="status">{tr.wbMapReading.replace("{sheet}", sheet)}</p> : (
        <div className="field-row">
          {fields.map((f) => (
            <label key={f}>
              {tr.wbMapFields[f]}
              <select aria-label={tr.wbMapFields[f]} value={choice[f] ?? ""} onChange={(e) => setChoice({ ...choice, [f]: e.target.value })}>
                <option value="">{tr.wbMapChoose}</option>
                {cands.map((c) => <option key={`${c.value}-${c.label}`} value={String(c.value)}>{c.label} ({tr.wbMapColumn.replace("{n}", String(Number(c.value) + 1))})</option>)}
              </select>
            </label>
          ))}
          <button type="button" disabled={busy} onClick={apply}>{tr.wbMapApply}</button>
        </div>
      )}
      {needAll && <p className="cell-msg" role="alert">{tr.wbMapNeedAll}</p>}
    </section>
  );
}
