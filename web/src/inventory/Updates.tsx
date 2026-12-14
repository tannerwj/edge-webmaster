import { useState } from "react";
import type { Batch, Receipt } from "../../../src/inventory/model";
import { CopyButton } from "../components/CopyButton";
import { Link } from "../components/nav";
import { field,rootPath,useData } from "../sites/client";
import { Pages,Progress,useAction,when } from "../sites/shared";
import { Comparison } from "./Comparison";

function normalize(site:string,form:FormData):Batch {
  let data;
  try { data=JSON.parse(field(form,"observations")); }
  catch { throw new Error("Check the JSON syntax. Use one object with site_url, observed_at and pages."); }
  if (data?.site_url!==site) throw new Error("Use the exact site_url for this website.");
  if (!Array.isArray(data.pages) || !Number.isSafeInteger(data.observed_at))
    throw new Error("Include a pages array and observed_at in Unix seconds.");
  if (Object.keys(data).some(k=>!["site_url","pages","label","observed_at","add_new"].includes(k)))
    throw new Error("Include only a site URL, observed_at, label and pages. Use the checkbox for new pages.");
  return {...data,add_new:form.has("add")};
}

function Input({site,show}:{site:string;show:(value?:Batch)=>void}) {
  const [text,set]=useState("");
  const check=useAction();
  const upload=useAction();
  const cmd="node scripts/inspect-build.mjs --dir dist --site "+site;
  const example=JSON.stringify({site_url:site,observed_at:Math.floor(Date.now()/1000),pages:[{url:"/",title:"Home"}]},null,2);
  return <section className="card">
    <h2>Refresh from a build</h2>
    <p>Update observed titles, main content hashes, edit dates or links. Keep page goals, intent, canonicals, topics, firsthand evidence and any fields you omit.</p>
    <details>
      <summary>Prepare an export</summary>
      <p>From the Edge Webmaster repository, point this command at a public HTML output directory. It only reads local files. Review the summary and adjust URL mapping with <code>--paths</code>.</p>
      <pre>{cmd}</pre>
      <CopyButton value={cmd} label="Copy build check" />
      <p>Append <code>--output inventory</code> to print one batch. Include <code>--include-links</code> only for complete static navigation. Save the JSON locally or paste it below.</p>
      <p>For other tools, use this shape with your actual observation time in Unix seconds.</p>
      <pre>{example}</pre>
    </details>
    <form onChange={()=>show()} onSubmit={check.submit(async form=>show(normalize(site,form)))}>
      <label>Choose inventory JSON<input type="file" accept=".json,application/json" disabled={upload.busy} onChange={e=>{
        const file=e.target.files?.[0];
        if (!file) return;
        e.target.value="";
        void upload.run(async()=>{
          set("");
          if (file.size>245000) throw new Error("Choose a smaller JSON batch.");
          set(await file.text());
        });
      }} /></label>
      {upload.status}
      <label>Build observations<textarea name="observations" disabled={upload.busy} value={text} rows={6} maxLength={245000}
        spellCheck={false} required onChange={e=>set(e.target.value)} placeholder={example} /></label>
      <small>Up to 100 pages. Use public URLs only. Each supplied links array replaces all outgoing links for that page. An empty array clears them.</small>
      <label className="inline-check"><input type="checkbox" name="add"/>Include new pages with an indexing goal</label>
      <button disabled={check.busy || upload.busy}>Preview inventory update</button>{check.status}
    </form>
  </section>;
}

function History({site,pick}:{site:string;pick:(id:string)=>void}) {
  const [offset,go]=useState(0);
  const {data,error,reload}=useData<{runs:Receipt[];next:number|null}>("inventory_history",{site_url:site,offset,limit:10});
  return <section className="card"><h2>Build update history</h2>
    {!data ? <Progress error={error} retry={reload} /> : <>
      {!data.runs.length && <p>No incremental updates saved yet.</p>}
      {data.runs.map(run=><div className="map-line" key={run.id}>
        <div><strong>{run.label}</strong>
          <small>{when(run.applied_at)} · {run.summary.add} added · {run.summary.update} updated · {run.summary.links_removed} links removed</small>
        </div>
        <button className="btn-small ghost" onClick={()=>pick(run.id)}>View changes</button>
      </div>)}
      <Pages offset={offset} next={data.next} change={go} step={10} />
    </>}
  </section>;
}

export function Updates({site}:{site:string}) {
  const [item,set]=useState<Batch|string>();
  const [version,reset]=useState(0);
  const [refresh,reload]=useState(0);
  function pick(value?:Batch|string) {
    set(value);
    if (!value) return;
    reset(n=>n+1);
    requestAnimationFrame(()=>document.getElementById("inventory-review")?.scrollIntoView({block:"start"}));
  }
  return <>
    <div className="card-head"><Link href={rootPath(site,"pages")}>← Page explorer</Link>
      <Link href={rootPath(site,"releases")}>Review a release →</Link></div>
    <Input site={site} show={pick} />
    {item && <Comparison key={version} site={site} item={item} done={id=>{pick(id);reload(n=>n+1);}} />}
    <History key={refresh} site={site} pick={pick} />
  </>;
}
