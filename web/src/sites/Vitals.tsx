import { useState } from "react";
import { LIMITS } from "../../../src/signals/vitals";
import type { DetailRow, ReportData } from "../../../src/signals/model";
import { DataTable, formatNumber, MetricsRow } from "./Numbers";
import { workspace } from "./client";
import { useAction } from "./shared";

const options = { lcp_ms: "Largest contentful paint", inp_ms: "Interaction to next paint", cls: "Cumulative layout shift" };
type Key = keyof typeof options;

function Column({ row, metric, maximum }: { row: DetailRow; metric: Key; maximum: number }) {
  const value = row[metric];
  const known = typeof value === "number";
  const flag = known && value > LIMITS[metric];
  const label = known ? formatNumber(metric, value) + (flag ? " · Above target" : " · Good") : "Missing";
  return <span title={row.start + " – " + row.end + " · " + label}
    className={known ? flag ? "vital-high" : "" : "vital-gap"} style={{ height: (known ? Math.max(1, 100 * value / maximum) : 4) + "%" }} />;
}

export function Vitals({ tables }: { tables: Record<string, DetailRow[]> }) {
  const [metric, select] = useState<Key>("lcp_ms");
  const devices = Object.keys(tables);
  const [device, setDevice] = useState(devices[0]);
  const rows = [...(tables[device ?? ""] ?? [])].reverse();
  const values = rows.flatMap(r => typeof r[metric] === "number" ? [r[metric]] : []);
  const maximum = Math.max(LIMITS[metric], ...values) * 1.15;
  const limit = formatNumber(metric, LIMITS[metric]);
  return <figure className="trend">
    <figcaption><strong>Real-user history · p75</strong><div className="row">
      <select value={device} aria-label="Visitor device" onChange={e => setDevice(e.target.value)}>
        {devices.map(d => <option key={d}>{d}</option>)}</select>
      <select value={metric} aria-label="Core Web Vital" onChange={e => select(e.target.value as Key)}>
        {Object.entries(options).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </select></div></figcaption>
    <p className="small">{device} · {rows.at(-1)?.assessment} overall · Good target for this metric ≤ {limit}</p>
    {values.length ? <>
      <div className="bars vital-chart" role="img" aria-label={options[metric] + " over " + rows.length + " weekly periods. Open data table for exact values."}>
        {rows.map(row => <Column key={row.end} row={row} metric={metric} maximum={maximum} />)}
        <div className="vital-limit" style={{ bottom: LIMITS[metric] * 100 / maximum + "%" }} />
      </div>
      <div className="axis"><span>{rows[0]?.end}</span><span>Target · {limit}</span><span>{rows.at(-1)?.end}</span></div>
    </> : <p>No observations on this device for this metric.</p>}
    <p className="muted small">Weekly values show the 75th percentile. Bars over the dashed line exceed the target. Gaps indicate unknown values.</p>
    <details><summary>Weekly data by device</summary>
      {Object.entries(tables).map(([name, series]) => <div key={name}><h3>{name}</h3><DataTable rows={series} /></div>)}
    </details>
  </figure>;
}

export function PagePerformance({ site_url, url }: { site_url: string; url: string }) {
  const check = useAction();
  const [result, show] = useState<{ mode: string; data: ReportData }>();
  const target = new URL(url);
  target.search = "";
  const load = (mode: string) => check.run(async () => {
    show(undefined);
    const data = await workspace<ReportData>("page_performance", { site_url, url: target.href, mode });
    show({ mode, data });
  });
  return <section className="card">
    <div className="card-head"><h2>Page performance</h2>
      <div className="row">
        <button type="button" className="ghost btn-small" disabled={check.busy} onClick={() => void load("field")}>Check real users</button>
        <button type="button" className="ghost btn-small" disabled={check.busy} onClick={() => void load("lab")}>Run lab test</button>
      </div></div>
    <p className="small muted">Each check uses two Google requests for this public page. Real-user history requires a CrUX key and enough traffic. These checks are temporary.</p>
    {target.href !== url && <p>Query parameters are excluded. Testing <code>{target.href}</code></p>}
    {check.busy && <p role="status">Checking phone and desktop…</p>}
    {check.status}
    {result && <>
      <p className="small">{result.data.coverage}</p>
      {result.mode === "field" ? <>
        <MetricsRow metrics={result.data.metrics} previous={result.data.previous} />
        <Vitals tables={result.data.tables ?? {}} />
      </> : <DataTable rows={result.data.tables?.Lighthouse ?? []} />}
    </>}
  </section>;
}
