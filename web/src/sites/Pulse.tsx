import { Link } from "../components/nav";
import { SOURCES, type Brief, type Source } from "../../../src/signals/model";
import { rootPath, useData } from "./client";
import { formatNumber, pretty } from "./Numbers";

const keyMetrics: Record<Source, string> = {
  logs: "server_errors", sitemaps: "issues", links: "unreached", release: "blockers", evidence: "conflicting_claims", inventory: "flagged", visibility: "recommendation_rate", search: "clicks", google_ai: "impressions", analytics: "key_events", bing: "issue_records", bing_ai: "citations",
  http: "server_error_rate", friction: "flagged_pages", vitals: "phone_lcp_ms", speed: "mobile_score", crawl: "requests", referrals: "referral_requests", indexnow: "verified",
};

export function Pulse({ site_url }: { site_url: string }) {
  const { data, error } = useData<Brief>("get_brief", { site_url, limit: 150 });
  if (!data) return <p role="status">{error ?? "Loading latest reports…"}</p>;
  const quick = data.opportunities[0];
  return <>
    {data.reports.length === 0 ?
      <section className="card site-cta"><div><h2>Collect a baseline</h2><p>Save your first report to begin tracking changes and opportunities.</p></div>
        <Link className="btn-link" href={rootPath(site_url, "reports")}>Collect reports</Link></section> :
      <><div className="card-head"><h2>Latest reports</h2><Link href={rootPath(site_url, "reports")}>Open reports →</Link></div>
        <div className="pulse">{data.reports.map(r => {
          const metric = keyMetrics[r.source];
          return <Link href={rootPath(site_url, "reports") + "?source=" + r.source} key={r.source}>
            <span className="provider-label">{SOURCES[r.source].name}</span>
            <strong>{formatNumber(metric, r.metrics[metric])}</strong>
            <small>{pretty(metric)} · {r.period}</small></Link>;
        })}</div></>}
    {quick && <section className="card card-accent">
      <div className="card-head"><span className="provider-label">Highest priority · {quick.priority}/100</span>
        <Link href={rootPath(site_url, "opportunities")}>All opportunities ({data.opportunities.length}) →</Link></div>
      <h3>{quick.title}{quick.query && " · " + quick.query}</h3>
      <p>{quick.evidence}</p><p className="muted">{quick.action}</p>
    </section>}
  </>;
}
