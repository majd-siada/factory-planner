"use client";
// The product register table: line, spec, allergen, brand, marking, unit and
// kg per carton for each product. Empty fields show (in grey) what the product
// name suggests. Used by the Products page (saved on the server) and by the
// trial page (kept in the browser).
import { useState } from "react";
import type { TrialLabels } from "@/lib/i18n";
import { LINES, type Line, type ProductRef } from "@/lib/planning";
import { defaultsFromName, MARKINGS, UNITS, type ProductInfo, type Register } from "@/lib/products";
import { SubmitButton } from "./submit-button";

type Key = keyof ProductInfo;

export function RegisterTable({ products, value, onChange, tr, guessLabels, newIds }: {
  products: ProductRef[];
  value: Register;
  onChange: (next: Register) => void;
  tr: TrialLabels;
  guessLabels: boolean; // true: an empty line means "use the guess from the name" (trial)
  newIds?: Set<string>;
}) {
  const set = (id: string, key: Key, raw: string) => {
    const v = raw === "" ? undefined : key === "line" || key === "kgPerCarton" ? Number(raw) : raw;
    const entry: Record<string, unknown> = { ...value[id], [key]: v };
    for (const k of Object.keys(entry)) if (entry[k] === undefined) delete entry[k];
    const next = { ...value, [id]: entry as ProductInfo };
    if (Object.keys(entry).length === 0) delete next[id];
    onChange(next);
  };

  return (
    <div className="table-scroll">
      <table className="register">
        <thead>
          <tr>
            <th scope="col" style={{ minWidth: "14em" }}>{tr.product}</th>
            <th scope="col">{tr.line}</th>
            <th scope="col">{tr.colSpec}</th>
            <th scope="col">{tr.colAllergen}</th>
            <th scope="col">{tr.colBrand}</th>
            <th scope="col">{tr.colMarking}</th>
            <th scope="col">{tr.colUnit}</th>
            <th scope="col">{tr.colKgPerCarton}</th>
          </tr>
        </thead>
        <tbody>
          {products.map(({ id, name }) => {
            const info = value[id] ?? {};
            const guess = defaultsFromName(name);
            const label = (field: string) => `${field}: ${name}`;
            const auto = (shown: string | number | undefined) => (shown === undefined ? (guessLabels ? "" : tr.notAssigned) : `(${shown})`);
            const isNew = newIds?.has(id);
            return (
              <tr key={id} className={isNew ? "new" : ""}>
                <th scope="row">
                  {name} <span className="muted small">{id}</span>
                  {isNew && <span className="badge">{tr.isNew}</span>}
                </th>
                <td>
                  <select aria-label={label(tr.line)} value={info.line ?? ""} onChange={(e) => set(id, "line", e.target.value)}>
                    <option value="">{guessLabels ? auto(guess.line && tr.lineNames[guess.line]) || tr.notAssigned : tr.notAssigned}</option>
                    {LINES.map((l: Line) => <option key={l} value={l}>{l} – {tr.lineNames[l]}</option>)}
                  </select>
                </td>
                <td><input aria-label={label(tr.colSpec)} size={8} maxLength={30} value={info.spec ?? ""} placeholder={guess.spec} onChange={(e) => set(id, "spec", e.target.value)} /></td>
                <td><input aria-label={label(tr.colAllergen)} size={12} maxLength={60} value={info.allergen ?? ""} onChange={(e) => set(id, "allergen", e.target.value)} /></td>
                <td><input aria-label={label(tr.colBrand)} size={10} maxLength={60} value={info.brand ?? ""} onChange={(e) => set(id, "brand", e.target.value)} /></td>
                <td>
                  <select aria-label={label(tr.colMarking)} value={info.marking ?? ""} onChange={(e) => set(id, "marking", e.target.value)}>
                    <option value="">{auto(guess.marking)}</option>
                    {MARKINGS.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                </td>
                <td>
                  <select aria-label={label(tr.colUnit)} value={info.unit ?? ""} onChange={(e) => set(id, "unit", e.target.value)}>
                    <option value="">{auto(guess.unit)}</option>
                    {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                  </select>
                </td>
                <td><input aria-label={label(tr.colKgPerCarton)} type="number" min="0" max="1000" step="0.001" style={{ width: "6em" }} value={info.kgPerCarton ?? ""} placeholder={guess.kgPerCarton?.toString()} onChange={(e) => set(id, "kgPerCarton", e.target.value)} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Normal mode: the whole register is sent as JSON to a server action. */
export function RegisterForm({ products, initial, tr, action }: {
  products: ProductRef[];
  initial: Register;
  tr: TrialLabels;
  action: (formData: FormData) => Promise<void>;
}) {
  // Products with no saved line are highlighted and get the guessed line pre-selected;
  // it is only stored when the planner presses Save.
  const newIds = new Set(products.filter((p) => !initial[p.id]?.line).map((p) => p.id));
  const [value, setValue] = useState<Register>(() => {
    const out: Register = { ...initial };
    for (const p of products) {
      const line = defaultsFromName(p.name).line;
      if (newIds.has(p.id) && line) out[p.id] = { ...out[p.id], line };
    }
    return out;
  });
  return (
    <form action={action} className="card">
      <input type="hidden" name="register" value={JSON.stringify(value)} />
      <p className="muted small">{tr.registerSaveHint}</p>
      <RegisterTable products={products} value={value} onChange={setValue} tr={tr} guessLabels={false} newIds={newIds} />
      <SubmitButton>{tr.save}</SubmitButton>
    </form>
  );
}
