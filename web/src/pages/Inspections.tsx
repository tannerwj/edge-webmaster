import { useState } from "react";
import { INSPECTORS, type Inspection, type Inspector, type PageView } from "../../../src/pages/model";
import { Link } from "../components/nav";
import { labels, rootPath, useData, workspace, type Context } from "../sites/client";
import { External } from "../sites/FindingView";
import { DataTable } from "../sites/Numbers";
import { Progress, useAction, when } from "../sites/shared";

function History({ site_url, check }: { site_url: string; check: Inspection }) {
  const { data, error, reload } = useData<{ history: Inspection[] }>("inspection_history", {
    site_url, url: check.url, provider: check.provider, limit: 30,
  });
  if (!data) return <Progress error={error} retry={reload} />;
  return <DataTable rows={data.history.map(h => ({ inspected: when(h.inspected_at), verdict: h.verdict,
    last_crawl: h.last_crawl ? when(h.last_crawl) : null, canonical: h.canonical, indexing: h.indexing }))} />;
}

function Check({ check: c, site_url }: { check: Inspection; site_url: string }) {
  const [show, toggle] = useState(false);
  return <section className="inspection">
    <div className="card-head"><h3>{labels[c.provider]}</h3><span className="pill pill-off">{c.verdict || "Unknown"}</span></div>
    <p>{c.coverage}</p>
    <small>Checked {when(c.inspected_at)} · Last crawl {c.last_crawl ? when(c.last_crawl) : "unknown"}</small>
    {c.provider === "gsc" && <>
      <div className="property-tags">{[c.indexing, c.robots, c.fetch].filter(Boolean).map(v => <span key={v}>{v}</span>)}</div>
      {c.rich_results && <small>Rich results · {c.rich_results}</small>}
      {c.canonical && <small>Google canonical · {c.canonical}</small>}
      {c.declared && <small>Declared canonical · {c.declared}</small>}
      {c.inspection_link && <small><External url={c.inspection_link} /></small>}
    </>}
    <details onToggle={e => toggle(e.currentTarget.open)}><summary>Inspection history</summary>
      {show && <History site_url={site_url} check={c} />}</details>
  </section>;
}

type Receipt = { results: { provider: Inspector; error?: string }[] };

export function Inspections({ site, item, reload, messages, update }: {
  site: Context; item: PageView; reload: () => void; messages: string[]; update: (messages: string[]) => void;
}) {
  const providers = INSPECTORS.filter(p => site.properties[p]);
  const [chosen, setChosen] = useState<Inspector[]>(providers);
  const { busy, run, status } = useAction();
  const { site_url } = site;
  return <section className="card">
    <h2>Index inspections</h2>
    {providers.length ? <>
      <p className="small muted">Fetch the providers’ last known status and save one inspection per UTC day. Each check uses provider quota.</p>
      <fieldset className="source-list" disabled={busy}><legend>Inspection sources</legend>
        {providers.map(p => <label key={p}><input type="checkbox" checked={chosen.includes(p)}
          onChange={e => setChosen(e.target.checked ? [...chosen, p] : chosen.filter(k => k !== p))} />{labels[p]}</label>)}
      </fieldset>
      <button disabled={busy || !chosen.length} onClick={() => run(async () => {
        const { results } = await workspace<Receipt>("inspect_pages", { site_url, urls: [item.url], providers: chosen });
        update(results.flatMap(r => r.error ? [labels[r.provider] + " · " + r.error] : []));
        if (results.some(r => !r.error)) reload();
      })}>{busy ? "Inspecting…" : "Inspect URL"}</button>
      {status}
      {messages.map(m => <p className="result-bad" role="alert" key={m}>{m}</p>)}
      {providers.map(p => item.checks[p] && <Check site_url={site_url} key={p} check={item.checks[p]!} />)}
    </> : <p><Link href={rootPath(site_url, "profile")}>Link a Google or Bing property</Link> to inspect this URL.</p>}
  </section>;
}
