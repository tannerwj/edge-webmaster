import { useState } from "react";
import type { DetailRow, ReportData } from "../../../src/signals/model";
import { Link } from "../components/nav";
import { pagePath, workspace } from "./client";
import { DataTable, formatNumber, MetricsRow, pretty } from "./Numbers";
import { useAction } from "./shared";

const metrics = ["requests", "server_errors", "server_error_rate", "client_errors", "missing", "throttled", "redirects", "bytes"];

function Timeline({ series }: { series: DetailRow[] }) {
  const [metric, choose] = useState("requests");
  const points = series.map(row => ({
    hour: String(row.hour_utc).replace("T"," ").slice(5),
    value: typeof row[metric] === "number" ? row[metric] : null,
  }));
  const peak = Math.max(0,...points.map(p => p.value ?? 0));
  const gaps = points.filter(p => p.value == null).length;
  if (!points.length || gaps === points.length) return <p className="muted">No hourly observations. Check the reporting window or try again later.</p>;
  if (points.length === 1) return <figure className="trend">
    <figcaption><strong>Hourly activity · UTC</strong><span>{points[0]?.hour}</span></figcaption>
    <p>{formatNumber("requests",Number(series[0]?.requests))} requests in this hour.</p>
  </figure>;
  return <figure className="trend">
    <figcaption><strong>Hourly activity · UTC</strong>
      <select value={metric} aria-label="Hourly metric" onChange={e => choose(e.target.value)}>
        {metrics.map(key => <option key={key} value={key}>{pretty(key)}</option>)}
      </select>
    </figcaption>
    <div className="bars vital-chart" role="img" aria-label={pretty(metric) + " by hour. Peak " + formatNumber(metric,peak) + ". " + gaps + " hours missing."}>
      {points.map(({ hour,value }) => <span key={hour} title={hour + " UTC · " + formatNumber(metric,value)}
        className={value == null ? "vital-gap" : metric !== "requests" && metric !== "bytes" ? "vital-high" : ""}
        style={{ height: (value == null ? 5 : peak ? value / peak * 100 : 0) + "%" }} />)}
    </div>
    <div className="axis"><span>{points[0]?.hour}</span><span>Peak {formatNumber(metric,peak)}</span><span>{points.at(-1)?.hour}</span></div>
    {gaps > 0 && <small>Dashed marks indicate hours with no reported data.</small>}
    <details><summary>Hourly data</summary><DataTable rows={series} /></details>
  </figure>;
}

function TrackedPaths({ site, rows }: { site: string; rows: DetailRow[] }) {
  const ranked = [...rows].sort((a,b) => Number(b.server_errors)-Number(a.server_errors) || Number(b.missing)-Number(a.missing));
  if (!rows.length) return null;
  return <>
    <h3>Tracked paths</h3>
    <small>Reported requests for public pages, sorted by server errors and missing responses.</small>
    <div className="data-table" tabIndex={0}><table>
      <thead><tr>{["Path","Requests","5xx","404 + 410","429","Redirects"].map(key => <th scope="col" key={key}>{key}</th>)}</tr></thead>
      <tbody>{ranked.map(row => <tr key={row.page}>
        <td><Link href={pagePath(site,String(row.page))}>{String(row.page).slice(site.length-1)}</Link></td>
        {["requests","server_errors","missing","throttled","redirects"].map(key => <td key={key}>{row[key]}</td>)}
      </tr>)}</tbody>
    </table></div>
  </>;
}

export function Traffic({ site, tables }: { site: string; tables: Record<string,DetailRow[]> }) {
  return <>
    <Timeline series={tables.Hourly ?? []} />
    <TrackedPaths site={site} rows={tables.Pages ?? []} />
    <div className="http-breakdowns">
      <h3>HTTP status codes</h3><DataTable rows={tables.Status ?? []} />
      <h3>Cache outcomes</h3><DataTable rows={tables.Cache ?? []} />
    </div>
  </>;
}

export function PathTraffic({ site_url, url }: { site_url: string; url: string }) {
  const check = useAction();
  const [hours, choose] = useState(6);
  const [data, show] = useState<ReportData>();
  const load = () => check.run(async () => {
    show(undefined);
    show(await workspace<ReportData>("http_activity", { site_url, url, hours }));
  });
  return <section className="card">
    <div className="card-head"><h2>HTTP traffic for this path</h2>
      <div className="row">
        <select className="compact-select" aria-label="Traffic window" value={hours} disabled={check.busy}
          onChange={e => { choose(Number(e.target.value)); show(undefined); }}>
          {[1,6,24].map(n => <option key={n} value={n}>{n} {n === 1 ? "hour" : "hours"}</option>)}
        </select>
        <button type="button" className="ghost btn-small" disabled={check.busy} onClick={() => void load()}>Check traffic</button>
      </div></div>
    <p className="small muted">Compare the latest complete hours to the preceding window. Uses Cloudflare read quota. Results are temporary.</p>
    {check.busy && <p role="status">Reading HTTP analytics…</p>}
    {check.status}
    {data && <>
      <p className="small">{data.period}</p>
      <MetricsRow metrics={data.metrics} previous={data.previous} />
      <p className="small muted">{data.coverage}</p>
      <Traffic site={site_url} tables={data.tables ?? {}} />
    </>}
  </section>;
}
