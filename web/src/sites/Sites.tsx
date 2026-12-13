import { useState } from "react";
import { Link } from "../components/nav";
import { CopyButton } from "../components/CopyButton";
import type { Connector } from "../api";
import { Visibility } from "../visibility/Visibility";
import { Opportunities } from "./Opportunities";
import { Pulse } from "./Pulse";
import { Signals } from "./Signals";
import { Changes, History } from "./Changes";
import { ProfileForm } from "./Profile";
import { labels, rootPath, useData, type Context, type Listing } from "./client";
import type { Provider } from "../../../src/sites/model";
import "./sites.css";

type Page = { sites: Listing[]; next: string | null };
const tabs = { overview: "Overview", reports: "Reports", opportunities: "Opportunities", visibility: "AI visibility", changes: "Changes", profile: "Profile" };

function discoveries(connectors: Connector[], sites: Listing[]) {
  const known = new Set(sites.map(site => new URL(site.site_url).hostname));
  const found = new Map<string, Set<string>>();
  for (const c of connectors) {
    if (c.namespace === "ga4") continue;
    for (const item of c.health?.items ?? []) {
      const host = item.startsWith("sc-domain:") ? item.slice(10) : URL.parse(item)?.hostname;
      if (!host || known.has(host)) continue;
      const sources = found.get(host) ?? new Set<string>();
      sources.add(c.provider);
      found.set(host, sources);
    }
  }
  return Array.from(found.entries()).sort(([a], [b]) => a.localeCompare(b));
}

export function SiteDirectory({ connectors, compact = false }: { connectors: Connector[]; compact?: boolean }) {
  const [pages, setPages] = useState([""]);
  const [query, setQuery] = useState("");
  const { data, error, reload } = useData<Page>("list_sites", { limit: compact ? 4 : 100, after: pages.at(-1) });
  if (!data) return <p role="status">{error ?? "Loading websites…"} {error && <button onClick={reload}>Retry</button>}</p>;
  const match = (value: string) => value.toLowerCase().includes(query.trim().toLowerCase());
  const sites = data.sites.filter(site => match(site.name + " " + site.site_url));
  const suggested = !data.next && pages.length === 1 ? discoveries(connectors, data.sites).filter(([host]) => match(host)) : [];
  const add = <Link className="btn-link" href="/sites/new">Add site</Link>;
  if (compact && !sites.length) return <section className="card site-cta"><div><h2>Set up your first site</h2>
    <p>Link properties and save a brief your agents can use across sessions.</p></div>{add}</section>;
  return <section className="sites">
    {compact ? <div className="section-title"><h2>Your sites</h2><Link href="/sites">Manage sites →</Link></div> :
      <><div className="overview-head"><h1>Sites</h1>{add}</div>
        <p className="muted">Open a site to review its evidence, brief an agent or record a change.</p>
        <input type="search" value={query} placeholder="Filter this page by name or domain" aria-label="Filter sites" onChange={e => setQuery(e.target.value)} /></>}
    {sites.length > 0 ? <div className="site-cards">{sites.map(site => (
      <Link key={site.site_url} className="site-card" href={rootPath(site.site_url)}>
        <div className="site-id"><span className="avatar" aria-hidden="true">{site.name.slice(0, 1).toUpperCase()}</span>
          <div><strong>{site.name}</strong><small>{new URL(site.site_url).hostname}</small></div></div>
        <div className="property-tags">
          {Object.keys(site.properties).map(key => <span key={key}>{labels[key as Provider]}</span>)}
          {!Object.keys(site.properties).length && <small>No linked properties</small>}
        </div>
      </Link>))}</div> : <p className="card">{query ? "No matching saved sites on this page." :
        "Add a domain to create a shared workspace for your agents. You can link providers later."}</p>}
    {!compact && <div className="row">
      {pages.length > 1 && <button className="ghost" onClick={() => setPages(pages.slice(0, -1))}>Previous</button>}
      {data.next && <button className="ghost" onClick={() => setPages([...pages, data.next!])}>Next</button>}
    </div>}
    {!compact && suggested.length > 0 && <section className="card">
      <h2>Found in your connections</h2><p className="muted">Confirm each domain and its suggested property links before saving.</p>
      {suggested.map(([host, providers]) => <div className="suggestion" key={host}><div><strong>{host}</strong>
        <small>{Array.from(providers).join(" · ")}</small></div>
        <Link href={"/sites/new?domain=" + encodeURIComponent(host)}>Add <span aria-hidden="true">→</span></Link></div>)}
    </section>}
  </section>;
}

function SiteOverview({ site }: { site: Context }) {
  const p = site.profile;
  return <div className="site-overview">
    <section className="card">
      <div className="card-head"><h2>Agent brief</h2><Link href={rootPath(site.site_url, "profile")}>Edit profile</Link></div>
      {p.goal && <p className="site-goal">{p.goal}</p>}
      {p.offering && <p>{p.offering}</p>}
      {p.audience && <p><strong>Audience</strong> · {p.audience}</p>}
      {p.market && <p><strong>Market</strong> · {p.market}</p>}
      {p.competitors.length > 0 && <p><strong>Competitors</strong> · {p.competitors.join(", ")}</p>}
      {!p.goal && !p.offering && !p.audience && <p className="muted">Describe what you offer, who you serve and what you want to achieve in Profile.</p>}
      <div className="property-tags">{p.topics.map(item => <span key={item}>{item}</span>)}</div>
    </section>
    <section className="card">
      <h2>Linked properties</h2>
      {Object.entries(site.properties).map(([key, value]) => <div className="property" key={key}>
        <span>{labels[key as Provider]}</span><code>{value}</code></div>)}
      {!Object.keys(site.properties).length && <p className="muted">Choose property IDs in Profile. Your agent's grants apply to each source.</p>}
      <Link href="/connections">Manage connections →</Link>
    </section>
    <section className="card card-wide">
      <div className="card-head"><h2>Latest changes</h2><Link href={rootPath(site.site_url, "changes")}>View history →</Link></div>
      <History changes={site.changes} />
    </section>
  </div>;
}

function SiteDetail({ site_url, page, section, connectors }: { site_url: string; page: string; section?: string; connectors: Connector[] }) {
  const { data: site, error, reload } = useData<Context>("get_context", { site_url });
  if (!site) return <section><Link href="/sites">← All sites</Link><p role="status">{error ?? "Loading profile…"}</p>
    {error && <button onClick={reload}>Retry</button>}</section>;
  const task = `Read sites.get_context({site_url:"${site.site_url}"}) in Edge Webmaster. Review the available evidence against the site's goals. Recommend the three most useful next actions and explain your evidence and any gaps. Make no changes.`;
  return <>
    <Link className="small" href="/sites">← All sites</Link>
    <header className="site-head">
      <div><h1>{site.name}</h1><a href={site.site_url} rel="noreferrer" target="_blank">{new URL(site_url).hostname} ↗</a></div>
      <CopyButton value={task} label="Copy task for agent" />
    </header>
    <nav className="site-tabs" aria-label="Site workspace">{Object.entries(tabs).map(([slug, label]) =>
      <Link key={slug} href={rootPath(site_url, slug)} aria-current={page === slug ? "page" : undefined}>{label}</Link>)}</nav>
    {page === "overview" && <><Pulse site_url={site_url} /><SiteOverview site={site} /></>}
    {page === "reports" && <Signals site_url={site_url} connectors={connectors} />}
    {page === "opportunities" && <Opportunities site_url={site_url} />}
    {page === "profile" && <ProfileForm connectors={connectors} site={site} />}
    {page === "visibility" && <Visibility site={site} section={section} />}
    {page === "changes" && <Changes site_url={site_url} />}
  </>;
}

export function Sites({ path, connectors }: { path: string; connectors: Connector[] }) {
  if (path === "/sites") return <SiteDirectory connectors={connectors} />;
  const match = path.match(/^\/sites\/([a-z0-9.-]+)\/([a-z-]+)(?:\/(.+))?$/);
  return <div className="sites">
    {path === "/sites/new" ? <><Link href="/sites">← All sites</Link><ProfileForm connectors={connectors} /></> :
      match && Object.hasOwn(tabs, match[2]!) ? <SiteDetail key={path} site_url={"https://" + match[1] + "/"} page={match[2]!} section={match[3]} connectors={connectors} /> :
      <Link href="/sites">Back to Sites</Link>}
  </div>;
}
