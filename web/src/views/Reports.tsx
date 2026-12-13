import type { Finding } from "../../../src/signals/search";
import { FindingView } from "../sites/FindingView";
import { useState } from "react";
import { api, errText, type Connector } from "../api";
import { Link } from "../components/nav";
import { CopyButton } from "../components/CopyButton";

const reports = [
  { ns: "gsc", label: "Top Google searches", tool: "gsc_query_search_analytics", field: "site_url", placeholder: "sc-domain:example.com", defaults: { dimensions: ["query"], row_limit: 25 } },
  { ns: "gsc", label: "Google AI performance", tool: "gsc_get_ai_performance", field: "site_url", placeholder: "sc-domain:example.com", defaults: { days: 28 } },
  { ns: "gsc", label: "Search opportunities", tool: "gsc_find_opportunities", field: "site_url", placeholder: "sc-domain:example.com", defaults: { days: 28 } },
  { ns: "ga4", label: "Traffic by channel", tool: "ga4_run_report", field: "property_id", placeholder: "123456789", defaults: { dimensions: ["sessionDefaultChannelGroup"], metrics: ["sessions"], limit: 25 } },
  { ns: "bing", label: "Bing search queries", tool: "bing_get_query_stats", field: "site_url", placeholder: "https://example.com/", defaults: {} },
  { ns: "cloudflare", label: "AI crawler activity", tool: "cloudflare_get_ai_crawl_report", field: "site_url", placeholder: "https://example.com/", defaults: { report: "activity" } },
  { ns: "pagespeed", label: "Mobile page speed", tool: "pagespeed_run", field: "url", placeholder: "https://example.com/", defaults: { strategy: "mobile" } },
];

type Report = typeof reports[number];
type Row = Record<string, unknown>;

function reportRows({ ns, tool }: Report, result: Row | Row[]): Row[] {
  if (Array.isArray(result)) return result;
  if (tool === "gsc_find_opportunities") return result.findings as Row[];
  if (tool === "gsc_get_ai_performance") {
    const traffic = (label: string, row: Row) => ({ "Page / period": label, Clicks: row.clicks, Impressions: row.impressions,
      CTR: typeof row.ctr === "number" ? (row.ctr * 100).toFixed(1) + "%" : "—" });
    return [
      ...(result.current ? [traffic("Current period", result.current as Row)] : []),
      ...(result.previous ? [traffic("Previous period", result.previous as Row)] : []),
      ...(result.pages as Row[]).map(item => traffic(item.page as string, item)),
    ];
  }
  if (ns === "pagespeed") {
    const mobile = result.result as Row;
    return [{ "Score / 100": typeof mobile.score === "number" ? Math.round(mobile.score * 100) : "—", LCP: mobile.lcp, CLS: mobile.cls, TTFB: mobile.ttfb }];
  }
  const rows = (result.rows ?? []) as Row[];
  if (ns === "cloudflare") return rows.map(r => ({ ...(r.dimensions as Row), Requests: r.count, Bytes: (r.sum as Row | undefined)?.edgeResponseBytes }));
  if (ns === "gsc") return rows.map((r) => ({ Query: (r.keys as string[]).join(", "), Clicks: r.clicks, Impressions: r.impressions }));
  return rows.map((r) => ({ Channel: (r.dimensionValues as { value: string }[])[0]?.value, Sessions: (r.metricValues as { value: string }[])[0]?.value }));
}

function ReportForm({ report, connector }: { report: Report; connector: Connector }) {
  const properties = report.ns === "ga4" ? (connector.health?.propertyIds ?? []).map((id) => id.replace(/^properties\//, "")) : connector.health?.items ?? [];
  const [property, setProperty] = useState(properties[0] ?? "");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [crawler, setCrawler] = useState("GPTBot");
  const [crawlReport, setCrawlReport] = useState("activity");
  const [days, setDays] = useState(report.ns === "gsc" ? 28 : 1);
  const [coverage, setCoverage] = useState("");
  const compareSearch = report.ns === "gsc" && report.tool !== "gsc_query_search_analytics";
  const crawlOptions = report.ns === "cloudflare" ? { user_agent: crawler.trim(), report: crawlReport, days } : compareSearch ? { days } : {};
  async function run() {
    setError("");
    setRows(null);
    setBusy(true);
    try {
      const { res, data } = await api<{ result: Row | Row[] }>(`/api/reports/${report.tool}`, {
        method: "POST", body: JSON.stringify({ ...report.defaults, [report.field]: property.trim(), ...crawlOptions }),
      });
      if (!res.ok) throw new Error(errText(data, "Could not run report."));
      setCoverage(!Array.isArray(data.result) && typeof data.result.coverage === "string" ? data.result.coverage : "");
      setRows(reportRows(report, data.result));
    } catch (e) { setError(e instanceof Error ? e.message : "Could not run report."); }
    finally { setBusy(false); }
  }
  if (!connector.tools.includes(report.tool) || !connector.configured) return <p>Connect {connector.name} to run this report. <Link href={`/connections/${connector.id}`}>Open setup →</Link></p>;
  return <>
    <form onSubmit={(e) => { e.preventDefault(); void run(); }}>
      <label htmlFor="property">{report.ns === "pagespeed" ? "Page URL" : report.ns === "ga4" ? "GA4 property ID" : report.ns === "cloudflare" ? "Cloudflare zone origin" : "Verified site property"}</label>
      <input id="property" required disabled={busy} type={report.ns === "pagespeed" ? "url" : "text"} list="report-properties" placeholder={report.placeholder} value={property} onChange={(e) => { setProperty(e.target.value); setRows(null); setError(""); }} />
      <datalist id="report-properties">{properties.map((p, i) => <option key={p} value={p}>{connector.health?.items?.[i]}</option>)}</datalist>
      {report.ns === "cloudflare" && <>
        <label>Report
          <select value={crawlReport} disabled={busy} onChange={e => { setCrawlReport(e.target.value); setRows(null); }}>
            <option value="activity">Requests by hour</option>
            <option value="paths">Requested paths</option>
            <option value="transfers">Data transfer</option>
            <option value="referrals">AI referrals (paid zones)</option>
          </select>
        </label>
        {crawlReport !== "referrals" && <label>Reported crawler user agent
          <input value={crawler} disabled={busy} required onChange={e => { setCrawler(e.target.value); setRows(null); }} />
        </label>}
        <label>Days
          <input type="number" min={1} max={30} value={days || ""} disabled={busy} required onChange={e => { setDays(Number(e.target.value)); setRows(null); }} />
        </label>
      </>}
      {compareSearch && <label>Days per period
        <input type="number" min={7} max={90} value={days || ""} required disabled={busy} onChange={e => { setDays(Number(e.target.value)); setRows(null); }} />
      </label>}
      <button disabled={busy || !property.trim()}>{busy ? "Running report…" : "Run report"}</button>
      {property.trim() && <CopyButton label="Copy task for agent" value={`Run ${report.tool} with ${JSON.stringify({ ...report.defaults, ...crawlOptions, [report.field]: property.trim() })} and summarize the results.`} />}
    </form>
    {error && <p role="alert" className="result result-bad">{error}{report.ns === "pagespeed" && error.includes("429") && <> The Google quota is exhausted. <Link href="/connections/pagespeed-crux">Configure a project API key</Link> or retry after the quota resets.</>}</p>}
    {rows && <div className="report-result" role="region" aria-label="Report results">
      {coverage && <p className="muted small">{coverage}</p>}
      {report.tool === "gsc_find_opportunities" && rows.length > 0 ? rows.map((item, i) =>
        <FindingView item={item as unknown as Finding} key={i} />) : rows.length ? <table><thead><tr>{Object.keys(rows[0]!).map((k) => <th key={k}>{k}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{Object.keys(rows[0]!).map((k) => <td key={k}>{typeof r[k] === "string" ? r[k] as string : JSON.stringify(r[k] ?? "—")}</td>)}</tr>)}</tbody></table> : <p>The provider returned no rows for this property.</p>}
    </div>}
  </>;
}

export function Reports({ connectors }: { connectors: Connector[] }) {
  const [tool, selectTool] = useState(() => reports.find((r) => connectors.some((c) => c.namespace === r.ns && c.configured))?.tool ?? reports[0]!.tool);
  const report = reports.find((r) => r.tool === tool)!;
  const connector = connectors.find((c) => c.namespace === report.ns);
  return <div><h1>Site reports</h1>
    <div className="report-layout">
      <label className="mobile-report-picker">Choose a report
        <select value={tool} onChange={e => selectTool(e.target.value)}>
          {reports.map(r => <option key={r.tool} value={r.tool}>{r.label}</option>)}
        </select>
      </label>
      <fieldset className="report-picker">
        <legend>Choose a report</legend>
        {reports.map((r) => {
          const provider = connectors.find((c) => c.namespace === r.ns);
          const ready = provider?.configured && provider.tools.includes(r.tool);
          return <label className="report-option" key={r.tool}>
            <input type="radio" name="report" checked={tool === r.tool} onChange={() => selectTool(r.tool)} />
            <span><strong>{r.label}</strong><small>{ready ? provider.name : "Setup required"}</small></span>
          </label>;
        })}
      </fieldset>
      <section className="card report-panel" aria-label={report.label}>
        <h2>{report.label}</h2>
        {connector && <ReportForm key={tool} report={report} connector={connector} />}
      </section>
    </div>
  </div>;
}
