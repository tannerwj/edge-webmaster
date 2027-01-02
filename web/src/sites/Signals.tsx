import { useState } from "react";
import { Traffic } from "./HttpTraffic";
import { Friction } from "./Friction";
import { Vitals } from "./Vitals";
import { Monitoring } from "./Monitoring";
import { Link } from "../components/nav";
import { CopyButton } from "../components/CopyButton";
import { fmtDate, type Connector } from "../api";
import { SOURCES, type Brief, type ReportData, type RefreshResult, type Source, type Summary } from "../../../src/signals/model";
import { reason, rootPath, useData, workspace } from "./client";
import { useAction } from "./shared";
import { DataTable, MetricsRow, Trend } from "./Numbers";

function Sources({ site_url, sources, connectors, changed }: {
  site_url: string; sources: Source[]; connectors: Connector[]; changed: (value: RefreshResult[]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const configured = (src: Source) => src === "bing_ai" || SOURCES[src].provider === "sites" || connectors.some(c => c.namespace === SOURCES[src].provider && c.configured && (src !== "vitals" || c.credentials_present));
  const realtime = useAction();
  const target = new URLSearchParams(location.search).get("source");
  const defaults = sources.filter(s => s === target && configured(s));
  const [checked, select] = useState(defaults.length ? defaults : sources.filter(s => configured(s) && ["search", "google_ai", "analytics", "bing", "crawl"].includes(s)));
  async function run() {
    setBusy(true);
    setError("");
    try {
      const { results } = await workspace<{ results: RefreshResult[] }>("refresh", { site_url, sources: checked });
      changed(results);
    } catch (err) { setError(reason(err)); }
    finally { setBusy(false); }
  }
  return <section className="card">
    <div className="card-head"><h2>Collect reports</h2><Link className="small" href={rootPath(site_url, "profile")}>Link properties →</Link></div>
    <p className="muted">Save one snapshot per source per UTC day. Refreshing replaces today’s snapshot. Provider quotas apply.</p>
    <fieldset className="source-list" disabled={busy}><legend>Sources</legend>
      {sources.map(key => <label key={key}><input type="checkbox" disabled={!configured(key)} checked={checked.includes(key)}
        onChange={e => select(e.target.checked ? [...checked, key] : checked.filter(k => k !== key))} />
        {SOURCES[key].name}{!configured(key) && " · connect first"}</label>)}
    </fieldset>
    <div className="row"><button onClick={() => void run()} disabled={!checked.length || busy}>
      {busy ? "Collecting…" : `Refresh selected (${checked.length})`}</button>
      {sources.includes("analytics") && configured("analytics") && <button className="ghost" disabled={realtime.busy}
        onClick={() => realtime.run(async () => {
          const result = await workspace<{ active_users: number | null; event_count: number | null; page_views: number | null; note: string }>(
            "realtime", { site_url });
          const counts = result.event_count === null ? "" :
            `Active users ${result.active_users} · Events ${result.event_count} · Page views ${result.page_views}. `;
          return `GA4 · Last 30 minutes at ${new Date().toLocaleTimeString()}. ${counts}${result.note}`;
        })}>{realtime.busy ? "Checking…" : "Check GA4 Realtime"}</button>}
      <Link href="/connections">Manage connections</Link>
      <Link href={rootPath(site_url,"pages/logs")}>Read server logs →</Link>
    </div>
    {realtime.status}
    {checked.includes("analytics") && <small>Acquisition reports end three days back. Use GA4 Realtime to check a recent visit.</small>}
    {checked.includes("bing_ai") && <small>Uses the latest <Link href={rootPath(site_url,"visibility/bing")}>Bing AI imports</Link> for this property.</small>}
    {checked.includes("friction") && <small>Clarity exports are shared across agents for the UTC day. Only public URLs in your page inventory are included.</small>}
    {checked.includes("logs") && <small>Uses the most recent imported UTC day. Confirm the date and sample coverage.</small>}
    {checked.includes("sitemaps") && <small>Checks saved sitemap files against the latest inventory. Refresh the files in Pages after a deployment.</small>}
    {checked.includes("links") && <small>Record the homepage’s internal links in Pages to trace routes through the supplied inventory.</small>}
    {checked.includes("http") && <small>Cloudflare reports the last 24 complete UTC hours for this hostname. Path detail covers up to 50 public inventory pages by intent and recency.</small>}
    {sources.includes("referrals") && <small>AI referrals require an eligible Cloudflare plan.</small>}
    {error && <p className="result-bad" role="alert">{error}</p>}
  </section>;
}

function ReportDetail({ site_url, source }: { site_url: string; source: Source }) {
  const [id, select] = useState("");
  const history = useData<{ history: Summary[] }>("report_history", { site_url, source, limit: 100 });
  const { data, error } = useData<ReportData & Summary>("get_report", { site_url, source, id, limit: 100 });
  return <section className="card">
    <div className="card-head">
      <h2>{SOURCES[source].name}</h2>
      {history.data && <select className="compact-select" value={id} aria-label="Saved snapshot" onChange={e => select(e.target.value)}>
        {history.data.history.map((h, i) => <option key={h.id} value={i ? h.id : ""}>{h.day}{i === 0 ? " · latest" : ""}</option>)}
      </select>}
    </div>
    {history.error && <p role="alert">{history.error}</p>}
    {data ? <>
      <p className="muted small">{data.period} · Saved {fmtDate(data.captured_at)}</p>
      <MetricsRow metrics={data.metrics} previous={data.previous} />
      <p className="muted small">{data.coverage}</p>
      {data.series && data.series.length > 0 && <Trend series={data.series} />}
      {source === "http" ? <Traffic site={site_url} tables={data.tables ?? {}} /> : source === "friction" ? <Friction site={site_url} rows={data.tables?.Pages ?? []} /> : source === "vitals" ? <Vitals key={data.id} tables={data.tables ?? {}} /> : Object.entries(data.tables ?? {}).map(([name, rows]) => <section key={name + data.id}>
        <h3>{name}</h3><DataTable rows={rows} />
      </section>)}
      {source === "bing_ai" && <p><Link href={rootPath(site_url, "visibility/bing")}>Compare Bing AI exports →</Link></p>}
      {source === "release" && <p><Link href={rootPath(site_url, "releases")}>Inspect release history →</Link></p>}
      {source === "logs" && <p><Link href={rootPath(site_url,"pages/logs")}>Inspect log history →</Link></p>}
      {source === "sitemaps" && <p><Link href={rootPath(site_url, "pages/sitemaps")}>Review sitemaps →</Link></p>}
      {source === "links" && <p><Link href={rootPath(site_url, "pages/links")}>Explore internal navigation →</Link></p>}
      {source === "inventory" && <p><Link href={rootPath(site_url, "pages")}>Explore the inventory →</Link></p>}
      {source === "evidence" && <p><Link href={rootPath(site_url, "visibility/evidence")}>Review source checks →</Link></p>}
      {source === "visibility" && <p><Link href={rootPath(site_url, "visibility")}>Open AI visibility →</Link></p>}
      <CopyButton label="Copy snapshot JSON" value={JSON.stringify(data, null, 2)} />
    </> : <p role="status">{error ?? "Loading snapshot…"}</p>}
  </section>;
}

export function Signals({ site_url, connectors }: { site_url: string; connectors: Connector[] }) {
  const { data, error, reload } = useData<Brief>("get_brief", { site_url });
  const suggested = useAction();
  const [source, setSource] = useState<Source>();
  const [results, setResults] = useState<RefreshResult[]>([]);
  const deepLink = new URLSearchParams(location.search).get("source");
  const selected = source ?? data?.reports.find(r => r.source === deepLink)?.source ?? data?.reports[0]?.source;
  if (!data) return <p role="status">{error ?? "Loading sources…"}</p>;
  const success = results.filter(r => r.report);
  function changed(items: RefreshResult[]) {
    setResults(items);
    setSource(items.find(r => r.report)?.source);
    reload();
  }
  return <>
    <Sources key={site_url} site_url={site_url} sources={data.available} connectors={connectors} changed={changed} />
    <Monitoring data={data} reload={reload} changed={changed} suggested={suggested} />
    {results.length > 0 && <div className="card" role="status">
      <strong>Saved {success.length} of {results.length} reports</strong>
      {results.filter(r => r.error).map(r => <p className="result-bad" key={r.source}>{SOURCES[r.source].name} · {r.error}</p>)}
      {success.length > 0 && <p><Link href={rootPath(site_url, "opportunities")}>View opportunities →</Link></p>}
    </div>}
    {selected && <><label>Saved reports<select value={selected} onChange={e => setSource(e.target.value as Source)}>
      {data.reports.map(r => <option key={r.source} value={r.source}>{SOURCES[r.source].name} · {r.day}</option>)}
    </select></label>
      <ReportDetail key={selected} source={selected} site_url={site_url} /></>}
  </>;
}
