import { useState } from "react";
import type { DetailRow, Metrics } from "../../../src/signals/model";

export const count = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 1 });
export const rate = (n?: number | null) => n == null ? "—" : count(n * 100) + "%";

export function pretty(key: string) {
  const name = key.replace(/_ms$/, "").replaceAll("_", " ").replace(/([a-z])([A-Z])/g, "$1 $2");
  return (name.slice(0, 1).toUpperCase() + name.slice(1)).replace(/\b(ai|http|utc|ctr|lcp|cls|inp|ttfb|url|tbt)\b/gi, s => s.toUpperCase());
}

export function formatNumber(key: string, value?: number | null) {
  if (value == null) return "—";
  if (key === "bytes" && value >= 1000) {
    const unit = Math.min(4, Math.floor(Math.log10(value) / 3));
    return count(value / 1000 ** unit) + " " + ["B","kB","MB","GB","TB"][unit];
  }
  if (key.endsWith("_cls") || key === "cls") return String(Number(value.toFixed(3)));
  if (key.endsWith("_ms")) return count(value) + " ms";
  if (key === "verified") return value ? "Yes" : "No";
  if (key === "ctr" || key === "share" || key.endsWith("_rate")) return rate(value);
  return count(value);
}

function delta(key: string, value: number, previous: number) {
  const change = value - previous;
  if (!change) return "No change";
  if (key === "position" || !previous) return "From " + count(previous);
  return (change > 0 ? "+" : "") + rate(change / previous) + " vs prior";
}

export function MetricsRow({ metrics, previous }: { metrics: Metrics; previous?: Metrics }) {
  return <dl className="metrics-row">{Object.entries(metrics).map(([key, value]) => {
    const before = previous?.[key];
    return <div key={key}><dt>{pretty(key)}</dt><dd>{formatNumber(key, value)}</dd>
      {value != null && before != null && <small title={"Previous period · " + formatNumber(key, before)}>{delta(key, value, before)}</small>}</div>;
  })}</dl>;
}

export function Trend({ series }: { series: DetailRow[] }) {
  const [metric, select] = useState("clicks");
  const max = Math.max(1, ...series.map(row => Number(row[metric])));
  return <figure className="trend">
    <figcaption><strong>Daily trend</strong>
      <select value={metric} aria-label="Trend metric" onChange={e => select(e.target.value)}>
        <option value="clicks">Clicks</option><option value="impressions">Impressions</option>
      </select>
    </figcaption>
    <div className="bars" role="img" aria-label={`Daily ${metric}. Peak ${max}. Open data table for exact values.`}>
      {series.map(row => <span key={row.date} title={row.date + " · " + row[metric] + " " + metric}
        style={{ height: 100 * Number(row[metric]) / max + "%" }} />)}
    </div>
    <div className="axis"><span>{series[0]?.date}</span><span>Peak {count(max)}</span><span>{series.at(-1)?.date}</span></div>
    <details><summary>Daily data</summary><DataTable rows={series} /></details>
  </figure>;
}

export function DataTable({ rows }: { rows: DetailRow[] }) {
  const [limit, setLimit] = useState(10);
  if (!rows.length) return <p className="muted">No rows returned.</p>;
  const columns = Array.from(new Set(rows.flatMap(row => Object.keys(row)))).filter(key => rows.some(row => row[key] != null && row[key] !== ""));
  return <>
    <div className="data-table" tabIndex={0}><table>
      <thead><tr>{columns.map(key => <th scope="col" key={key}>{pretty(key)}</th>)}</tr></thead>
      <tbody>{rows.slice(0, limit).map((row, i) => <tr key={i}>{columns.map(key => {
        const value = row[key];
        return <td key={key} title={key === "bytes" && value != null ? value + " bytes" : undefined}>{typeof value === "number" ? formatNumber(key, value) : value ?? "—"}</td>;
      })}</tr>)}</tbody>
    </table></div>
    {rows.length > limit && <button className="ghost btn-small" onClick={() => setLimit(limit + 20)}>Show more ({rows.length - limit} remaining)</button>}
  </>;
}
