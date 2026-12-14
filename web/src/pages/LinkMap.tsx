import { useEffect, useRef, useState } from "react";
import { FILTERS, type Edit, type Filter, type LinkMap, type LinkPage, type Route } from "../../../src/navigation/model";
import { Link } from "../components/nav";
import { field, pagePath, rootPath, useData } from "../sites/client";
import { Pages, Progress, quantity, useAction, when } from "../sites/shared";
import { pathOf, TestChanges, type Plan } from "./TestChanges";

const views: Record<Filter,string> = {
  priorities:"Review first",all:"All mapped pages",unreached:"No recorded route",deep:"Four or more steps",
  required:"Required by other pages",unchecked:"Outgoing links unknown",
};

function Overview({ data }: { data: LinkMap }) {
  const s = data.stats;
  const known = s.pages-s.unchecked;
  return <>
    <div className="card-head"><h2>Routes from {pathOf(data.entry)}</h2>
      <Link href={rootPath(data.site_url,"reports?source=links")}>Save a report →</Link>
    </div>
    <p className="small">{s.pages} eligible pages · {s.links} recorded links · Outgoing links checked on {known} pages</p>
    <dl className="metrics-row">
      <div><dt>Reachable</dt><dd>{s.reachable}</dd></div>
      <div><dt>No route</dt><dd>{s.unreached}</dd><small>{s.high_intent_unreached} high intent</small></div>
      <div><dt>4+ steps</dt><dd>{s.deep}</dd></div>
      <div><dt>Required pages</dt><dd>{s.required}</dd></div>
    </dl>
    <p className="small muted">Routes reflect the supplied inventory. An unchecked page or a link outside this directory can hide a working route.</p>
    <details><summary>Map coverage</summary>
      <p>{data.coverage}</p>
      <p>Oldest record {when(data.oldest)} · Latest {when(data.newest)}</p>
      <p>Excluded {data.excluded_pages} pages and {data.excluded_links} links from eligible pages.</p>
    </details>
  </>;
}

function RouteView({ site,route,trace,add,entry }: { site: string; route: Route; trace:(url:string)=>void;
  add: ((change: Edit)=>void) | undefined; entry:string }) {
  const p = route.page;
  return <section className="card">
    <div className="card-head"><h2>Route to {pathOf(p.url)}</h2>
      <Link href={pagePath(site,p.url)}>Page evidence →</Link>
    </div>
    {p.depth===null ? <strong>No recorded route from {pathOf(entry)}</strong> : <>
      <small>Shortest recorded route · {quantity(p.depth,"step")}</small>
      <ol className="link-route">{route.path.map((url,i)=><li key={url}>
        {i===10 && route.omitted>0 && <small>{route.omitted} intermediate pages omitted</small>}
        <Link href={pagePath(site,url)}>{pathOf(url)}</Link>
      </li>)}</ol>
    </>}
    {p.required_via && <p>Every recorded route to this page passes through <Link href={pagePath(site,p.required_via)}>{pathOf(p.required_via)}</Link>.</p>}
    {p.dependents>0 && <>
      <p><strong>{quantity(p.dependents,"other page")}</strong> {p.dependents===1 ? "depends" : "depend"} on this page. Trace a destination to look for another way in.</p>
      <div className="row">{route.examples.map(url=><button key={url} className="ghost btn-small" onClick={()=>trace(url)}>Trace {pathOf(url)}</button>)}</div>
    </>}
    {route.suggestions.length>0 && <>
      <h3>Possible entrances</h3>
      <small>Check that a link fits the source page and helps visitors.</small>
      {route.suggestions.map(s=><div className="map-line" key={s.from}>
        <div><Link href={pagePath(site,s.from)}>{pathOf(s.from)}</Link>
          <small>{s.reason} Proposed route takes {quantity(s.depth,"step")}.</small></div>
        <button disabled={!add} className="ghost btn-small" onClick={()=>add?.({action:"add",from:s.from,to:p.url})}>Preview link</button>
      </div>)}
    </>}
    {route.targets.length>0 && <details>
      <summary>Outgoing links · first {route.targets.length} of {p.outgoing}</summary>
      {route.targets.map(url=><div className="map-line" key={url}>
        <Link href={pagePath(site,url)}>{pathOf(url)}</Link>
        <button className="ghost btn-small" disabled={!add} onClick={()=>add?.({action:"remove",from:p.url,to:url})}>Test removal</button>
      </div>)}
    </details>}
    {p.url!==entry && <button disabled={!add} className="ghost btn-small" onClick={()=>add?.({action:"retire",from:p.url})}>Test retiring this page</button>}
  </section>;
}

function Row({ page:p,trace }: { page: LinkPage; trace:()=>void }) {
  return <div className="map-line">
    <div><strong>{pathOf(p.url)}</strong>
      <small>{[p.title,p.topic,"Intent "+p.intent+"/5"].filter(Boolean).join(" · ")}</small>
      <small>{p.depth===null ? "No recorded route" : quantity(p.depth,"step")} · {p.incoming} incoming
        {p.links_known ? " · "+p.outgoing+" outgoing" : " · Outgoing unknown"}
        {p.dependents>0 ? " · "+p.dependents+" dependent" : ""}</small>
    </div>
    <button className="ghost btn-small" aria-label={"Trace "+pathOf(p.url)} onClick={trace}>Trace route</button>
  </div>;
}

const focus = (id: string) => requestAnimationFrame(()=>{
  const node = document.getElementById(id);
  node?.focus({preventScroll:true});
  node?.scrollIntoView({block:"start"});
});

function Exploration({ site,entry,initial }: { site: string; entry:string; initial:string }) {
  const [view, choose] = useState<Filter>("priorities");
  const [search, filter] = useState("");
  const [url, select] = useState(initial);
  const [offset, change] = useState(0);
  const [draft, set] = useState<Plan>({version:"",changes:[]});
  const { submit } = useAction();
  const { data,error,reload } = useData<LinkMap>("link_map",{site_url:site,entry,view,search,offset,limit:12,url:url || undefined});
  const requested = useRef(false);
  useEffect(()=>{
    if (requested.current && (data?.route || error)) {
      requested.current=false;
      focus("link-trace");
    }
  },[data,error]);
  function trace(value: string) {
    if (value===url) { focus("link-trace"); return; }
    requested.current=Boolean(value);
    select(value);
  }
  function add(edit: Edit) {
    if (!data) return;
    set({version:draft.changes.length ? draft.version : data.version,changes:[...draft.changes,edit]});
    focus("link-preview");
  }
  return <>
    {data && <section className="card"><Overview data={data} /></section>}
    <div id="link-trace" tabIndex={-1}>
      {error && <section className="card"><Progress error={error} retry={reload} />
        <div className="row"><Link href={pagePath(site,new URL(entry,site).href)}>Check the entry page →</Link>
          {url && <button className="ghost btn-small" onClick={()=>trace("")}>Clear page selection</button>}</div>
      </section>}
      {data && data.route && <RouteView site={site} entry={data.entry} route={data.route} trace={trace} add={draft.changes.length<25 ? add : undefined} />}
    </div>
    {data && <TestChanges site={site} entry={entry} version={data.version} draft={draft} set={set} />}
    <section className="card">
      <div className="card-head"><h2>Page routes</h2>{data && <small>{data.total} {data.total===1 ? "match" : "matches"}</small>}</div>
      <form className="page-filters map-filters" onSubmit={submit(async form=>{filter(field(form,"search"));change(0);})}>
        <input name="search" aria-label="Search mapped pages" placeholder="Path, title or topic" maxLength={300} />
        <select aria-label="Route filter" value={view} onChange={e=>{choose(e.target.value as Filter);change(0);}}>
          {FILTERS.map(key=><option key={key} value={key}>{views[key]}</option>)}
        </select>
        <button className="ghost">Search</button>
      </form>
      {!data && !error && <Progress />}
      {data && <>
        {!data.pages.length && <p className="muted">No matching paths. Choose All mapped pages to trace an individual route.</p>}
        {data.pages.map(p=><Row key={p.url} page={p} trace={()=>trace(p.url)} />)}
        <Pages offset={offset} next={data.next} step={12} change={change} />
      </>}
    </section>
  </>;
}

export function Navigation({ site, url }: { site:string; url:string | null }) {
  const [entry, set] = useState("/");
  const { submit,status } = useAction();
  return <>
    <Link href={rootPath(site,"pages")}>← Page explorer</Link>
    <section className="card">
      <h2>Internal navigation</h2>
      <p>Trace paths from the homepage or start in one directory. Include the entry page and its outgoing links in your inventory first.</p>
      <form className="open-page" onSubmit={submit(async form=>{
        const path = field(form,"entry");
        const target = URL.parse(path,site);
        if (!path.startsWith("/") || path.startsWith("//") || !target || target.pathname.startsWith("//") || target.origin+"/"!==site || /[?#@]|%40/i.test(path) || !path.endsWith("/"))
          throw new Error("Choose a directory on this site starting and ending with /.");
        set(target.pathname);
      })}>
        <input aria-label="Entry directory" name="entry" defaultValue="/" maxLength={700} required />
        <button>Map directory</button>{status}
      </form>
      <small>Changing the directory clears the preview. The map supports 1,500 pages and 25,000 internal links.</small>
    </section>
    <Exploration key={entry} site={site} entry={entry} initial={entry==="/" ? url ?? "" : ""} />
  </>;
}
