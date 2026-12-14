import { useState } from "react";
import type { Site } from "../../../src/sites/model";
import type { FileSpec, Saved } from "../../../src/sitemaps/model";
import { Link } from "../components/nav";
import { field,rootPath,useData } from "../sites/client";
import { Progress, useAction, when } from "../sites/shared";
import { Draft } from "./Draft";
import { parseFile } from "./format";
import { Providers } from "./Providers";
import { ReviewFile } from "./Review";

type Listing = { files:Saved[]; next:number|string|null };

function Input({ site,show }: {site:string; show:(file?:FileSpec)=>void}) {
  const [source,set] = useState("");
  const check = useAction();
  const upload = useAction();
  return <section className="card">
    <h2>Check a sitemap</h2>
    <p>Compare a URL list or sitemap index with your current inventory. The browser reads the file locally. Only public URLs, dates and review options go to the workspace.</p>
    <form onChange={()=>show()} onSubmit={check.submit(async form=>{
      const parsed = parseFile(source);
      show({ sitemap_url:field(form,"url"),directory:field(form,"directory") || "/",
        complete:form.has("complete"),...parsed });
    })}>
      <div className="site-fields">
        <label>Sitemap URL<input name="url" type="url" required maxLength={700} defaultValue={site+"sitemap.xml"} /></label>
        <label>Directory to check<input name="directory" defaultValue="/" maxLength={700} /></label>
      </div>
      <label>Choose XML or a text list<input type="file" accept=".xml,.txt,text/xml,application/xml,text/plain" disabled={upload.busy}
        onChange={e=>{
          const file = e.target.files?.[0];
          if (!file) return;
          e.target.value="";
          void upload.run(async()=>{
            set("");
            if (file.size>1500000) throw new Error("Choose a file under 1.5 MB.");
            set(await file.text());
          });
        }} /></label>
      {upload.status}
      <label>Sitemap contents<textarea rows={5} value={source} required disabled={upload.busy} maxLength={1500000}
        onChange={e=>set(e.target.value)} placeholder="XML or one full public HTTPS URL per line" /></label>
      <small>Up to 1,000 entries. Remove private URLs, queries and contact details before checking.</small>
      <label className="inline-check"><input type="checkbox" name="complete" />This lists every intended page in the directory</label>
      <small>Leave unchecked for partial files and sitemap indexes.</small>
      <button disabled={check.busy || upload.busy}>Preview sitemap</button>
      {check.status}
    </form>
  </section>;
}

function History({ site, url, pick }: {site:string;url?:string;pick:(file:Saved)=>void}) {
  const [anchor,set] = useState<string|number>();
  const { data,error,reload } = useData<Listing>("list_sitemaps",{
    site_url:site,sitemap_url:url,...(url ? {before:anchor} : {after:anchor}),limit:10,
  });
  return <section className="card">
    <h2>{url ? "File history" : "Saved sitemaps"}</h2>
    {!data ? <Progress error={error} retry={reload} /> : <>
      {!data.files.length && <p className="muted">No saved files here yet.</p>}
      {data.files.map(row=><div className="map-line" key={row.sitemap_url+row.revision}>
        <div><strong>{new URL(row.sitemap_url).pathname}</strong><small>Revision {row.revision} · {row.total} entries · {when(row.recorded_at)}</small></div>
        <button className="ghost btn-small" onClick={()=>pick(row)}>Open revision {row.revision}</button>
      </div>)}
      <div className="row">
        {anchor && <button className="ghost btn-small" onClick={()=>set(undefined)}>First page</button>}
        {data.next!=null && <button className="ghost btn-small" onClick={()=>set(data.next!)}>More files</button>}
      </div>
    </>}
  </section>;
}

export function Sitemaps({site}: {site:Site}) {
  const [file,select] = useState<FileSpec|Saved>();
  const [generation,reset] = useState(0);
  const [saved,reload] = useState(0);
  function pick(item:Saved) {
    select(item);
    reset(n=>n+1);
    requestAnimationFrame(()=>document.getElementById("sitemap-review")?.scrollIntoView({block:"start"}));
  }
  const active = file && "revision" in file ? file.sitemap_url : undefined;
  return <>
    <div className="card-head"><Link href={rootPath(site.site_url,"pages")}>← Page explorer</Link>
      <Link href={rootPath(site.site_url,"reports?source=sitemaps")}>Sitemap reports →</Link></div>
    <Input site={site.site_url} show={item=>{select(item);if (item) reset(n=>n+1);}} />
    {file && <ReviewFile key={generation} site={site} input={file} saved={item=>{reload(n=>n+1);pick(item);}} />}
    <Providers site={site} />
    <Draft site={site.site_url} />
    {active && <History key={active+generation} site={site.site_url} url={active} pick={pick} />}
    <History key={"saved"+saved} site={site.site_url} pick={pick} />
  </>;
}
