"use client";
// A two-or-three way switch built on native radio inputs (keyboard + screen reader for free).
export function SegmentedSwitch({ name, label, options, value, onChange }: { name: string; label: string; options: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <fieldset className="segmented">
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <label key={o.id} className={value === o.id ? "seg active" : "seg"}>
          <input type="radio" name={name} value={o.id} checked={value === o.id} onChange={() => onChange(o.id)} />
          <span>{o.label}</span>
        </label>
      ))}
    </fieldset>
  );
}
