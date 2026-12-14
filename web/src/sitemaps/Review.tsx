import { useState } from "react";
import { FLAGS, VIEWS, type Detail, type FileSpec, type Review, type Saved, type View } from "../../../src/sitemaps/model";
import type { Site } from "../../../src/sites/model";
import { Link } from "../components/nav";
import { pagePath,rootPath,useData,workspace } from "../sites/client";
import { MetricsRow, pretty } from "../sites/Numbers";
import { Pages, Progress, quantity, useAction, when } from "../sites/shared";

function Row({ site,row,index }: {site:string;row:Detail;index:boolean}) {
  const path = new URL(row.url).pathname;
  return <div className="map-line">
    <div>
      {index ? <strong>{path}</strong> : <Link href={pagePath(site,row.url)}>{path}</Link>}
      <small>{row.occurrences ? row.occurrences===1 ? "1 entry" : row.occurrences+" entries" : "Not listed"}
        {row.change && " · "+pretty(row.change)}{row.lastmod && " · lastmod "+row.lastmod}
        {row.modified_at && " · Edited "+when(row.modified_at)}
      </small>
      {row.canonical && row.canonical!==row.url && <small>Canonical {row.canonical}</small>}
      {row.flags.length>0 && <div className="property-tags">{row.flags.map(f=><span key={f}>{FLAGS[f]}</span>)}</div>}
    </div>
  </div>;
}

function Adopt({ site,rows,refresh }: { site:string;rows:Detail[];refresh:()=>void }) {
  const { submit,status,busy } = useAction();
  return <form onSubmit={submit(async form=>{
    const pages = form.getAll("page");
    if (!pages.length) throw new Error("Choose one or more URLs after verifying they should be indexed.");
    const result = await workspace<{saved:number}>("record_pages",{site_url:site,pages});
    refresh();
    return "Added "+quantity(result.saved,"page")+".";
  })}>
    <p>Choose verified pages to add with an indexing goal. Existing records are preserved.</p>
    {rows.map(row=><label key={row.url} className="inline-check"><input type="checkbox" name="page" value={row.url} />{new URL(row.url).pathname}</label>)}
    <button disabled={busy}>Add selected to inventory</button>{status}
  </form>;
}

function Stats({ data }: {data:Review}) {
  const s = data.summary;
  return <>
    <MetricsRow metrics={{ unique:s.unique,issues:s.issues,duplicates:s.duplicates,date_issues:s.date_issues,
      ...(data.file.kind==="index" ? { child_issues:s.child_issues } : { missing:s.missing,untracked:s.untracked,conflicts:s.conflicts }) }} />
    {data.previous!=null ? <p>Compared with revision {data.previous} · {s.added} added · {s.removed} removed · {s.changed} changed</p> :
      <p className="muted small">No preceding file with the same scope for comparison.</p>}
    {!data.file.complete && data.file.kind==="urlset" && <small>Partial list. Missing pages are unknown.</small>}
    <details><summary>What was checked</summary><p className="small">{data.coverage}</p></details>
  </>;
}

export function ReviewFile({ site, input, saved }: {
  site:Site; input:FileSpec|Saved; saved:(file:Saved)=>void;
}) {
  const preview = "entries" in input;
  const site_url = site.site_url;
  const [view, filter] = useState<View>("issues");
  const [offset, change] = useState(0);
  const save = useAction();
  const file = preview ? input : {sitemap_url:input.sitemap_url,revision:input.revision};
  const {data,error,reload} = useData<Review>(preview ? "check_sitemap" : "get_sitemap",{site_url,...file,view,offset,limit:15});
  const proposal = "actions/new?sitemap="+encodeURIComponent(input.sitemap_url);
  return <section className="card" id="sitemap-review">
    <div className="card-head">
      <h2>{preview ? "Sitemap preview" : "Saved revision "+input.revision}</h2>
      {data && preview && <button disabled={save.busy} onClick={()=>void save.run(async()=>{
        const result = await workspace<{file:Saved}>("save_sitemap",{site_url,...input,digest:data.file.digest,revision:data.file.revision});
        saved(result.file);
      })}>Save for comparison</button>}
    </div>
    <p>{input.sitemap_url}</p>
    <small>{input.kind==="index" ? "Sitemap index" : input.complete ? "Complete URL set" : "Partial URL set"} · {input.directory}
      {!preview && " · Saved "+when(input.recorded_at)}</small>
    {save.status}
    {preview && <p className="small muted">Saving records this list for the site’s agents. It leaves your inventory and search providers unchanged.</p>}
    {!data ? <Progress error={error} retry={reload} /> : <>
      <Stats data={data} />
      <div className="card-head">
        <h3>{quantity(data.total,"result")}</h3>
        <select className="compact-select" aria-label="Sitemap rows" value={view}
          onChange={e=>{filter(e.target.value as View);change(0);}}>
          {VIEWS.map(v=><option key={v} value={v}>{pretty(v)}</option>)}
        </select>
      </div>
      {!data.total && <p>No matching rows in this view.</p>}
      {!!data.total && !preview && view==="untracked" ? <Adopt key={offset} rows={data.rows} site={site_url} refresh={reload} /> :
        data.rows.map(row=><Row site={site_url} row={row} index={input.kind==="index"} key={row.url} />)}
      <Pages offset={offset} next={data.next} step={15} change={change} />
      {!preview && (site.properties.gsc || site.properties.bing) && <>
        <p className="small">Check the published file and resolve outstanding issues before requesting submission.</p>
        <Link href={rootPath(site_url,proposal)}>Prepare sitemap submission →</Link>
      </>}
    </>}
  </section>;
}
