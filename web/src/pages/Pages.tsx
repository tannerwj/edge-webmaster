import { Logs } from "../logs/Logs";
import { Updates } from "../inventory/Updates";
import { Sitemaps } from "../sitemaps/Sitemaps";
import { Navigation } from "./LinkMap";
import { Coverage } from "./Coverage";
import { useState } from "react";
import { PAGE_ORDERS, PAGE_VIEWS, type PageListing, type PageSummary } from "../../../src/pages/model";
import type { RefreshResult } from "../../../src/signals/model";
import { CopyButton } from "../components/CopyButton";
import { Link, navigate } from "../components/nav";
import { field, lines, pagePath, rootPath, useData, workspace, type Context } from "../sites/client";
import { count, pretty } from "../sites/Numbers";
import { Pages, Progress, quantity, useAction } from "../sites/shared";
import { PageDetail } from "./PageDetail";

const viewNames = { all: "All pages", tracked: "In inventory", discovered: "Newly observed", issues: "Flagged", links: "Internal links",
  indexing: "Indexing", release: "Release checks", ai: "AI activity", friction: "Visitor friction", conversions: "With key events", changed: "Recently changed" };

function GoToPage({ site_url }: { site_url: string }) {
  const { submit, status } = useAction();
  return <form className="open-page" onSubmit={submit(async form => {
    const input = field(form, "url");
    const url = URL.parse(input, site_url);
    if (!url || url.origin + "/" !== site_url || url.username || url.password || url.hash)
      throw new Error("Choose a page on this site without a fragment.");
    navigate(pagePath(site_url, url.href));
  })}>
    <input name="url" aria-label="Page URL or path" placeholder="Enter a URL or path on this site" maxLength={2048} required />
    <button>Open URL</button>{status}
  </form>;
}

type Added = { saved: number; skipped: number; skipped_urls: string[] };

function ImportPages({ site_url, reload }: { site_url: string; reload: () => void }) {
  const { submit, busy, status } = useAction();
  const [json, setJson] = useState(false);
  const task = `Read sites.get_context({site_url:"${site_url}"}). Preview authorized build observations with sites.plan_inventory. Omit any incomplete internal link lists. Review new pages, changed evidence and removed links. With explicit write authorization use sites.apply_inventory with the reviewed digest. Use sites.record_pages with URL-only additions for a public sitemap. Confirm sites.list_pages and report skipped entries. No website or provider changes.`;
  return <details className="card">
    <summary>Import page inventory</summary>
    <p>Use your site build or sitemap. A URL alone adds a missing page and preserves any existing record.</p>
    <Link href={rootPath(site_url,"pages/updates")}>Preview partial updates without replacing owner fields →</Link>
    <CopyButton value={task} label="Copy inventory task" />
    <form onSubmit={submit(async (form, el) => {
      const raw = field(form, "pages");
      const pages = json ? JSON.parse(raw) : lines(raw).map(url => ({ url: url.startsWith("/") && !url.startsWith("//") ? new URL(url, site_url).href : url }));
      if (json && !confirm("Each structured record will replace its existing metadata and links. Continue?")) return;
      const added = await workspace<Added>("record_pages", { site_url, pages });
      el.reset(); reload();
      const skipped = added.skipped ? " · " + added.skipped + " preserved or outdated" : "";
      return added.saved + " saved" + skipped;
    })}>
      <label>Input format<select value={json ? "json" : "lines"} onChange={e => setJson(e.target.value === "json")}>
        <option value="lines">URLs or paths, one per line</option><option value="json">JSON records</option></select></label>
      <label>{json ? "Page records" : "URLs or paths"}<textarea key={String(json)} rows={6} required name="pages"
        placeholder={json ? JSON.stringify([{ url: site_url, title: "Home", links: ["/pricing"] }]) : "/\n/pricing\n/contact"} /></label>
      <small>Up to 100 URLs, 2,500 internal links and 256 KB per import.{json && " Structured records replace existing fields and links."}</small>
      <button disabled={busy}>Import pages</button>{status}
    </form>
  </details>;
}

function Row({ item, site_url }: { item: PageSummary; site_url: string }) {
  const metric = (n: number | undefined) => n == null ? "—" : count(n);
  const m = item.metrics;
  return <Link className="page-row" href={pagePath(site_url, item.url)}>
    <div className="page-identity">
      <strong>{item.title || item.url.slice(site_url.length - 1)}</strong>
      {item.title && <small>{item.url.slice(site_url.length - 1)}</small>}
      <small>{[item.topic, item.expectation || "Observed only", item.first_issue].filter(Boolean).join(" · ")}</small>
    </div>
    <div><small>Google clicks</small>{metric(m.clicks)}</div>
    <div><small>Sessions</small>{metric(m.sessions)}</div>
    <div><small>Key events</small>{metric(m.key_events)}</div>
    <div><small>AI citations</small>{metric(m.cited_answers)}</div>
    <div className="page-open">{item.priority ? <span className="pill pill-warn">{item.priority}/100</span> : "→"}</div>
  </Link>;
}

function SaveAudit({ site_url }: { site_url: string }) {
  const { run, busy, status } = useAction();
  return <div>
    <button className="ghost btn-small" disabled={busy} onClick={() => run(async () => {
      const saved = await workspace<{ results: RefreshResult[] }>("refresh", { site_url, sources: ["inventory"] });
      const result = saved.results[0];
      if (!result?.report) throw new Error(result?.error ?? "Could not save this report.");
      return "Saved inventory findings to Opportunities.";
    })}>Save inventory report</button>
    {status}
  </div>;
}

function Inventory({ site_url }: { site_url: string }) {
  const [offset, change] = useState(0);
  const [search, setSearch] = useState("");
  const [view, filter] = useState("all");
  const [order, sort] = useState("priority");
  const { data, error, reload } = useData<PageListing>("list_pages", { site_url, offset, search, view, order, limit: 15 });
  return <>
    <section className="card">
      <div className="card-head"><h2>Page explorer</h2><Link href={rootPath(site_url, "reports")}>Collect reports →</Link></div>
      <GoToPage site_url={site_url} />
      <div className="row">
        <Link href={rootPath(site_url,"pages/updates")}>Refresh from a build →</Link>
        <Link href={rootPath(site_url,"pages/links")}>Explore internal navigation →</Link>
        <Link href={rootPath(site_url,"pages/sitemaps")}>Review sitemaps →</Link>
      </div>
    </section>
    <ImportPages site_url={site_url} reload={reload} />
    <section className="card">
      <div className="card-head"><h2>URL evidence</h2><SaveAudit site_url={site_url} /></div>
      {data && <p className="muted">{quantity(data.total, "URL")} · {data.stats.tracked} in inventory · {data.stats.issues} flagged · {data.stats.cited} cited · {data.stats.with_events} with key events</p>}
      <div className="page-filters">
        <input type="search" value={search} aria-label="Search pages" maxLength={300} placeholder="Search URLs, titles or topics"
          onChange={e => { setSearch(e.target.value); change(0); }} />
        <select aria-label="Page filter" value={view} onChange={e => { filter(e.target.value); change(0); }}>
          {PAGE_VIEWS.map(v => <option key={v} value={v}>{viewNames[v]}</option>)}
        </select>
        <select aria-label="Page order" value={order} onChange={e => { sort(e.target.value); change(0); }}>
          {PAGE_ORDERS.map(v => <option key={v} value={v}>{pretty(v)}</option>)}
        </select>
      </div>
      {!data ? <Progress error={error} retry={reload} /> : <>
        {!data.pages.length && <p>{data.total ? "No pages match this filter." : "Import URLs or collect reports to see pages here."}</p>}
        {data.pages.map(item => <Row key={item.url} site_url={site_url} item={item} />)}
        <Pages offset={offset} change={change} step={15} next={data.next} />
        <small>Missing metrics appear as dashes. AI citations count observed answers that link to this exact URL.</small>
        <Coverage data={data} />
      </>}
    </section>
  </>;
}

export function PagesView({ site, section }: { site: Context; section?: string }) {
  const url = new URLSearchParams(location.search).get("url");
  if (section === "logs") return <Logs key={site.site_url} site={site.site_url}/>;
  if (section === "updates") return <Updates key={site.site_url} site={site.site_url}/>;
  if (section === "sitemaps") return <Sitemaps key={site.site_url} site={site} />;
  if (section === "links") return <Navigation key={site.site_url} site={site.site_url} url={url} />;
  return section === "detail" && url ? <PageDetail site={site} url={url} /> : <Inventory site_url={site.site_url} />;
}
