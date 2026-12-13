import { useState } from "react";
import type { Candidate, Discovery, Match } from "../../../src/sites/discovery-model";
import { PROVIDERS, type Properties, type Provider } from "../../../src/sites/model";
import type { Connector } from "../api";
import { Link } from "../components/nav";
import { field, labels, reason, rootPath, workspace } from "./client";
import { useAction } from "./shared";

type Cursor = { after?: string; ga4_offset?: number; cloudflare_page?: number };
const host = (root: string) => new URL(root).hostname;
const basis = {
  domain: "Domain property", origin: "Exact hostname", prefix: "URL prefix", zone: "Zone",
  parent: "Broader scope", stream: "Stream origin",
};

function Property({ root, provider, matches }: { root: string; provider: Provider; matches: Match[] }) {
  const options = matches.filter(m => m.provider === provider);
  const [property, choose] = useState(options.find(m => m.suggested)?.property ?? "");
  const match = options.find(m => m.property === property);
  if (!options.length) return null;
  return <label>{labels[provider]}
    <select name={root + provider} value={property} onChange={e => choose(e.target.value)}>
      <option value="">Leave unlinked</option>
      {options.map(m => <option key={m.property} value={m.property}>{m.property} · {basis[m.basis]}</option>)}
    </select>
    <small>{match ? basis[match.basis] + " · " + match.evidence : "Review " + options.map(m => m.property).join(", ")}</small>
  </label>;
}

function Review({ site, active, select, error }: { site: Candidate; active: boolean; select: () => void; error?: string }) {
  const name = host(site.site_url);
  return <section className="card candidate">
    <label className="inline-check"><input type="checkbox" checked={active} onChange={select} />
      <strong>{name}</strong></label>
    {active ? <div className="site-fields">
      <label>Brand name for {name}<input name={site.site_url + "brand"} required maxLength={100} placeholder="Customer-facing brand" /></label>
      {PROVIDERS.map(ns => <Property root={site.site_url} provider={ns} key={ns} matches={site.matches} />)}
    </div> : <div className="property-tags">
      {site.matches.map(m => <span key={m.provider + m.property}>{labels[m.provider]} · {m.property} · {basis[m.basis]}</span>)}
    </div>}
    {error && <p role="alert" className="result-bad">{error}</p>}
  </section>;
}

function propertyArgs(data: FormData, site_url: string) {
  const properties: Properties = {};
  for (const ns of PROVIDERS) {
    const value = field(data, site_url + ns);
    if (value) properties[ns] = value;
  }
  return { site_url, properties, name: field(data, site_url + "brand"), profile: {} };
}

function Results({ data, move, cursor, pending }: { data: Discovery; move: (args: Cursor) => void; cursor: Cursor; pending: boolean }) {
  const [picked, select] = useState<string[]>([]);
  const [errors, update] = useState<Record<string, string>>({});
  const [saved, added] = useState<string[]>([]);
  const action = useAction();
  const candidates = data.candidates.filter(c => !c.saved && !saved.includes(c.site_url));
  const existing = data.candidates.filter(c => c.saved);
  const lock = pending || action.busy || !!picked.length;
  const save = action.submit(async data => {
    const entries = picked.map(root => propertyArgs(data, root));
    const failures: Record<string, string> = {};
    const done: string[] = [];
    for (const entry of entries) {
      try { await workspace("save_site", entry); done.push(entry.site_url); }
      catch (e) { failures[entry.site_url] = reason(e); }
    }
    added(prev => [...prev, ...done]);
    select(Object.keys(failures));
    update(failures);
  });
  function toggle(root: string) {
    select(prev => prev.includes(root) ? prev.filter(url => url !== root) : [...prev, root]);
  }
  return <>
    <section className="card">
      <h2>Discovery results</h2>
      {data.sources.map(s => <p className="small" key={s.provider}><strong>{labels[s.provider]}</strong> · {s.message}</p>)}
      {existing.length > 0 && <details><summary>Already saved ({existing.length})</summary>
        {existing.map(s => <p key={s.site_url}><Link href={rootPath(s.site_url, "profile")}>{host(s.site_url)}</Link></p>)}</details>}
    </section>
    {!!saved.length && <section className="card">
      <h2>New workspaces</h2><p>Review the setup checklist and add a customer brief for each site.</p>
      {saved.map(url => <p key={url}><Link href={rootPath(url)}>{host(url)} →</Link></p>)}
    </section>}
    {candidates.length ? <form onSubmit={save}>
      <h2>Choose sites to add</h2>
      <p className="small muted">Check the live hostname, enter a brand name and confirm each property. A parent domain may include several websites. You can leave any property unlinked.</p>
      {candidates.map(c => <fieldset className="discovery-group" key={c.site_url}
        disabled={action.busy || pending || (!picked.includes(c.site_url) && picked.length >= 20)}>
        <Review site={c} active={picked.includes(c.site_url)} select={() => toggle(c.site_url)} error={errors[c.site_url]} />
      </fieldset>)}
      <button disabled={!picked.length || pending || action.busy}>{action.busy ? "Adding sites…" : "Add selected sites (" + picked.length + ")"}</button>
      {action.status}
    </form> : <p className="muted">No other eligible sites in these results. <Link href="/sites/new">Add a site manually</Link></p>}
    <div className="row">
      {data.next && <button disabled={lock} className="ghost" onClick={() => move({ ...cursor, after: data.next! })}>Next sites</button>}
      {data.ga4_next && <button disabled={lock} className="ghost" onClick={() => move({ ...cursor, after: "", ga4_offset: data.ga4_next! })}>Next GA4 properties</button>}
      {data.cloudflare_next && <button disabled={lock} className="ghost" onClick={() => move({ ...cursor, after: "", cloudflare_page: data.cloudflare_next! })}>Next zones</button>}
    </div>
  </>;
}

export function Discover({ connectors }: { connectors: Connector[] }) {
  const active = PROVIDERS.filter(ns => connectors.some(c => c.namespace === ns && c.configured));
  const [providers, choose] = useState(active);
  const [result, show] = useState<{ data: Discovery; cursor: Cursor }>();
  const action = useAction();
  const scan = (cursor: Cursor) => void action.run(async () => {
    const data = await workspace<Discovery>("discover", { providers, ...cursor, limit: 20 });
    show({ data, cursor });
  });
  return <>
    <Link href="/sites">← All sites</Link>
    <h1>Find sites</h1>
    <section className="card">
      <h2>Check existing connections</h2>
      <p>Look for matching HTTPS hosts across accounts. This uses provider read quota and checks up to ten GA4 properties at once. No site is added until you confirm it.</p>
      {active.length ? <>
        <fieldset disabled={action.busy || !!result} className="source-list"><legend>Sources to check</legend>
          {active.map(ns => <label key={ns}><input type="checkbox" checked={providers.includes(ns)}
            onChange={e => choose(e.target.checked ? [...providers, ns] : providers.filter(p => p !== ns))} />{labels[ns]}</label>)}
        </fieldset>
        {result ? <button className="ghost" disabled={action.busy} onClick={() => show(undefined)}>Start a new search</button> :
          <button disabled={!providers.length || action.busy} onClick={() => scan({})}>{action.busy ? "Checking connections…" : "Find matching sites"}</button>}
        {action.status}
      </> : <Link href="/connections">Connect a provider to begin →</Link>}
    </section>
    {result && <Results data={result.data} cursor={result.cursor} pending={action.busy} move={scan} key={JSON.stringify(result.cursor)} />}
  </>;
}
