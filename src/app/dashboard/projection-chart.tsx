// Stock projection line chart: plain SVG, no chart library. A data table is
// included for screen readers and keyboard users.
import { ScrollRegion } from "../components/ScrollRegion";
import type { ProjectionResponse } from "@/lib/inventory-types";

const COLORS = ["#00647a", "#0e9e45", "#b45309", "#7c3aed", "#be123c", "#0369a1"];
const W = 720, H = 280, PAD = { l: 52, r: 56, t: 12, b: 28 };

export interface ChartLabels { scrollTable: string; title: string; description: string; projected: string; date: string; target: string }

export function ProjectionChart({ data, labels }: { data: ProjectionResponse; labels: ChartLabels }) {
  const series = data.items;
  const dates = data.dates;
  const all = series.flatMap((s) => [...s.stock, ...s.withPlan, ...s.target]);
  if (all.length === 0) return null;
  const min = Math.min(0, ...all), max = Math.max(...all);
  const x = (i: number) => PAD.l + (i * (W - PAD.l - PAD.r)) / Math.max(1, dates.length - 1);
  const y = (v: number) => PAD.t + ((max - v) * (H - PAD.t - PAD.b)) / (max - min || 1);
  const path = (vals: number[]) => vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const ticks = [min, (min + max) / 2, max].map(Math.round);

  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby="chart-title chart-desc" width="100%">
        <title id="chart-title">{labels.title}</title>
        <desc id="chart-desc">{labels.description}</desc>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="#d5e3e6" />
            <text x={PAD.l - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill="#5b6b70">{t}</text>
          </g>
        ))}
        {dates.map((d, i) => (i % Math.ceil(dates.length / 8) === 0 ? <text key={d} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="#5b6b70">{d.slice(5)}</text> : null))}
        {series.map((s, k) => (
          <g key={s.id}>
            <path d={path(s.target)} fill="none" stroke={COLORS[k % COLORS.length]} strokeDasharray="5 4" strokeOpacity="0.6" />
            <path d={path(s.stock)} fill="none" stroke={COLORS[k % COLORS.length]} strokeWidth="2.5" />
            {/* Direct label, so series are not told apart by colour alone (WCAG 1.4.1). */}
            <text x={x(dates.length - 1) + 4} y={y(s.stock[s.stock.length - 1] ?? 0) + 4} fontSize="11" fontWeight="700" fill={COLORS[k % COLORS.length]}>{s.id}</text>
          </g>
        ))}
      </svg>
      <ul className="legend">
        {series.map((s, k) => (
          <li key={s.id}><span className="swatch" style={{ background: COLORS[k % COLORS.length] }} aria-hidden="true" />{s.name}</li>
        ))}
      </ul>
      <details>
        <summary>{labels.projected} ({labels.date})</summary>
        <ScrollRegion label={labels.projected} suffix={labels.scrollTable}>
          <table>
            <thead>
              <tr><th scope="col">{labels.date}</th>{series.map((s) => <th scope="col" key={s.id} className="num">{s.name}</th>)}</tr>
            </thead>
            <tbody>
              {dates.map((d, i) => (
                <tr key={d}><th scope="row">{d}</th>{series.map((s) => <td key={s.id} className="num plain">{s.stock[i]}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      </details>
    </figure>
  );
}
