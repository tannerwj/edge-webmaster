import { useState } from "react";
import { Link } from "../components/nav";
import { SectionNav } from "../components/SectionNav";
import { CopyButton } from "../components/CopyButton";
import type { Connector } from "../api";
import { Experiments, ImportSites, Inbox, PagesView, Panel, Releases, Tasks, Visibility } from "../panels";
import { Discover } from "./Discover";
import { Readiness } from "./Readiness";
import { Opportunities } from "./Opportunities";
import { Pulse } from "./Pulse";
import { Signals } from "./Signals";
import { AgentHandoff, handoff } from "./AgentHandoff";
import { Submissions } from "./Submissions";
import { Changes, History } from "./Changes";
import { ProfileForm } from "./Profile";
import { labels, rootPath, useData, type Context } from "./client";
import { matches, Queues, SiteCard, type Queue } from "./Portfolio";
import type { Portfolio, PortfolioItem } from "../../../src/signals/model";
import type { Provider } from "../../../src/sites/model";

const tabs = { overview: "Overview", tasks: "Tasks", reports: "Reports", pages: "Pages", opportunities: "Opportunities", visibility: "AI visibility", changes: "Changes", releases: "Releases", actions: "Submissions", experiments: "Experiments", profile: "Profile" };

function discoveries(connectors: Connector[], sites: PortfolioItem[]) {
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
  const [queue, select] = useState<Queue>("all");
  const { data, error, reload } = useData<Portfolio>("portfolio", { limit: 25, after: pages.at(-1) });
  if (!data) return <p role="status">{error ?? "Loading websites…"} {error && <button onClick={reload}>Retry</button>}</p>;
  const match = (value: string) => value.toLowerCase().includes(query.trim().toLowerCase());
  const sites = data.sites.filter(site => matches(site, queue) && match(site.name + " " + site.site_url)).slice(0, compact ? 3 : 25);
  const suggested = queue === "all" && !data.next && pages.length === 1 ? discoveries(connectors, data.sites).filter(([host]) => match(host)) : [];
  const add = <div className="row"><Link href="/sites/inbox">Priority inbox</Link><Link href="/sites/discover">Find sites</Link><Link href="/sites/import">Import sites</Link><Link className="btn-link" href="/sites/new">Add site</Link></div>;
  if (compact && !sites.length) return <section className="card site-cta"><div><h2>Set up your first site</h2>
    <p>Link properties and save a brief your agents can use across sessions.</p></div>{add}</section>;
  return <section className="sites">
    {compact ? <div className="section-title"><h2>Site priorities</h2><div className="row"><Link href="/sites/inbox">Priority inbox</Link><Link href="/sites">Manage sites →</Link></div></div> :
      <><div className="overview-head"><h1>Sites</h1>{add}</div>
        {!!data.sites.length && <Queues queue={queue} select={select} data={data} />}
        <input type="search" value={query} placeholder="Filter this page by name or domain" aria-label="Filter sites" onChange={e => setQuery(e.target.value)} /></>}
    {sites.length > 0 ? <div className="site-cards">{sites.map(site => <SiteCard key={site.site_url} item={site} compact={compact} />)}</div> : <p className="card">{query || queue !== "all" ? "No matching saved sites on this page." :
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
      <div className="row"><Link href={"/sites/inbox?site="+encodeURIComponent(site.site_url)}>Site inbox →</Link>
        <Link href="/connections">Manage connections →</Link>
        <Link href={"/tokens?site=" + encodeURIComponent(site.site_url)}>Grant an agent access →</Link></div>
    </section>
    <section className="card card-wide">
      <div className="card-head"><h2>Latest changes</h2><Link href={rootPath(site.site_url, "changes")}>View history →</Link></div>
      <History changes={site.changes} />
    </section>
    <AgentHandoff site_url={site.site_url} />
    <Readiness site_url={site.site_url} />
  </div>;
}

function workflowFor(page: string, section?: string) {
  if (page === "pages" && section === "logs") return "log_investigation";
  if (page === "pages" && section === "updates") return "inventory_update";
  if (page === "pages" && section === "sitemaps") return "sitemap_review";
  if (page === "pages" && section === "links") return "navigation_review";
  if (page === "tasks") return "task_handoff";
  if (page === "experiments") return "experiment_review";
  if (["actions","changes","releases"].includes(page)) return "release_review";
  if (page === "profile") return "site_onboarding";
  if (page !== "visibility") return "site_check_in";
  switch (section?.split("/")[0]) {
    case "influence": return "source_review";
    case "bing": return "bing_ai_review";
    case "coverage": return "answer_map";
    case "evidence": return "verify_claims";
    case "questions":
    case "studies": return "visibility_study";
    default: return "recommendation_gaps";
  }
}

function SiteDetail({ site_url, page, section, connectors }: { site_url: string; page: string; section?: string; connectors: Connector[] }) {
  const { data: site, error, reload } = useData<Context>("get_context", { site_url });
  if (!site) return <section><Link href="/sites">← All sites</Link><p role="status">{error ?? "Loading profile…"}</p>
    {error && <button onClick={reload}>Retry</button>}</section>;
  const url = page === "pages" && section === "detail" ? URL.parse(new URLSearchParams(location.search).get("url") ?? "") : null;
  const task = url && url.origin + "/" === site.site_url && !url.username && !url.password && !url.hash
    ? handoff("url_investigation", site.site_url, url.href)
    : handoff(workflowFor(page,section), site.site_url);
  return <>
    <header className="site-head">
      <Link className="all-sites" href="/sites">← All sites</Link>
      <div><h1>{site.name}</h1><a href={site.site_url} rel="noreferrer" target="_blank">{new URL(site_url).hostname} ↗</a></div>
      <CopyButton value={task} label="Copy task for agent" />
    </header>
    <SectionNav style="site-tabs" label="Site workspace" items={tabs} active={page} path={slug => rootPath(site_url,slug)} />
    <Panel>
      {page === "overview" && <><Pulse site_url={site_url} /><SiteOverview site={site} /></>}
      {page === "releases" && <Releases site={site_url} section={section} />}
      {page === "tasks" && <Tasks site={site_url} section={section} />}
      {page === "reports" && <Signals site_url={site_url} connectors={connectors} />}
      {page === "opportunities" && <Opportunities site_url={site_url} />}
      {page === "profile" && <ProfileForm connectors={connectors} site={site} />}
      {page === "pages" && <PagesView site={site} section={section} />}
      {page === "visibility" && <Visibility site={site} section={section} />}
      {page === "experiments" && <Experiments site={site} />}
      {page === "actions" && <Submissions site={site} section={section} />}
      {page === "changes" && <Changes site_url={site_url} />}
    </Panel>
  </>;
}

export function Sites({ path, connectors }: { path: string; connectors: Connector[] }) {
  if (path === "/sites") return <SiteDirectory connectors={connectors} />;
  const match = path.match(/^\/sites\/([a-z0-9.-]+)\/([a-z-]+)(?:\/(.+))?$/);
  return <div className="sites">
    {path === "/sites/import" ? <Panel><ImportSites /></Panel> : path === "/sites/inbox" ? <Panel><Inbox /></Panel> : path === "/sites/discover" ? <Discover connectors={connectors} /> : path === "/sites/new" ? <><Link href="/sites">← All sites</Link><ProfileForm connectors={connectors} /></> :
      match && Object.hasOwn(tabs, match[2]!) ? <SiteDetail key={path + location.search} site_url={"https://" + match[1] + "/"} page={match[2]!} section={match[3]} connectors={connectors} /> :
      <Link href="/sites">Back to Sites</Link>}
  </div>;
}
