import { useState } from "react";
import type { Site } from "../../../src/sites/model";
import type { Remote, Status } from "../../../src/sitemaps/model";
import { Link } from "../components/nav";
import { rootPath, workspace } from "../sites/client";
import { useAction, when } from "../sites/shared";

const provider = {gsc:"Google",bing:"Bing"};

function Listing({ item, site }: {item:Remote;site:string}) {
  const timing = (date:number|null)=>date ? when(date) : "Unknown";
  return <div className="map-line">
    <div><strong>{new URL(item.url).pathname}</strong> · {item.state}
      <small>Submitted {timing(item.submitted)} · Last read {timing(item.last_read)}</small>
      <small>URLs {item.count ?? "—"} · Errors {item.errors ?? "—"} · Warnings {item.warnings ?? "—"}</small></div>
    <Link href={rootPath(site,"actions/new?sitemap="+encodeURIComponent(item.url)+"&provider="+item.provider)}>Prepare submission →</Link>
  </div>;
}

export function Providers({ site }: {site:Site}) {
  const check = useAction();
  const [data,show] = useState<{results:Status[];coverage:string}>();
  const linked = site.properties.gsc || site.properties.bing;
  return <section className="card">
    <div className="card-head"><h2>Search engine status</h2>
      {linked && <button className="ghost btn-small" disabled={check.busy} onClick={()=>void check.run(async()=>{
        show(undefined);
        show(await workspace("sitemap_status",{site_url:site.site_url}));
      })}>{check.busy ? "Checking…" : "Check provider status"}</button>}
    </div>
    {linked ? <p className="small muted">Uses read quota on linked Google and Bing properties. Nothing is sent for indexing.</p> :
      <Link href={rootPath(site.site_url,"profile")}>Link Google Search Console or Bing to read processing status →</Link>}
    {check.status}
    {data?.results.map(r=><div key={r.provider}>
      <h3>{provider[r.provider]}</h3>
      {r.error && <p role="alert">{r.error}</p>}
      {!r.error && !r.rows.length && <p>No matching files reported.</p>}
      {r.rows.map((item,i)=><Listing key={i} item={item} site={site.site_url} />)}
      {r.more && <small>Showing the first 100 matching files.</small>}
    </div>)}
    {data && <small>{data.coverage}</small>}
  </section>;
}
