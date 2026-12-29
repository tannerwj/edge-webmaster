import { useLayoutEffect, useRef, useState } from "react";
import { ISSUES, STATES, type Difference, type Run, type Receipt, type Details, type Batch } from "../../../src/inventory/model";
import { Link } from "../components/nav";
import { pagePath,rootPath,useData,workspace } from "../sites/client";
import { MetricsRow,pretty } from "../sites/Numbers";
import { Pages,Progress,quantity,useAction,when } from "../sites/shared";

const names={update:"Update",add:"Add",unchanged:"Unchanged",skip:"Skip new",blocked:"Blocked"};
const applied={update:"Updated",add:"Added",unchanged:"Unchanged",skip:"Skipped",blocked:"Blocked"};

function Examples({title,items}:{title:string;items:string[]}) {
  if (!items.length) return null;
  return <small>{title} · {items.map(link=>new URL(link).pathname).join(", ")}</small>;
}

function Change({item,site,saved}:{item:Difference;site:string;saved:boolean}) {
  const links=item.links;
  const revise=saved && (item.state==="update" || item.state==="add");
  return <div className="map-line">
    <div>
      <Link href={pagePath(site,item.url)}>{new URL(item.url).pathname}</Link>
      <small>{(saved ? applied : names)[item.state]} · {item.revision ? "Revision "+item.revision : "New page"}
        {revise && " → "+(item.revision+1)}</small>
      {item.issues.map(key=><small className="result-bad" key={key}>{ISSUES[key]}</small>)}
      {item.title && <p>{item.title.before && item.title.before+" → "}<strong>{item.title.after}</strong></p>}
      {item.content_hash && <small>Main content SHA-256 · {item.content_hash.before?.slice(0,12) || "Unknown"} → {item.content_hash.after.slice(0,12)}</small>}
      {item.modified_at && <small>Modified · {item.modified_at.before ? when(item.modified_at.before) : "Unknown"} → {when(item.modified_at.after)}</small>}
      {links && <>
        <small>Internal links · {links.before ?? "Unknown"} → {links.after} · {links.added} added · {links.removed} removed</small>
        <Examples title="Added" items={links.added_examples} />
        <Examples title="Removed" items={links.removed_examples} />
      </>}
      {item.evidence_count>0 && <small>{item.evidence_count} evidence {item.evidence_count===1 ? "entry" : "entries"} retained</small>}
      {item.targets>0 && item.state==="update" && <small>{quantity(item.targets,"answer assignment")} to recheck</small>}
    </div>
  </div>;
}

function Impact({run,saved}:{run:Run; saved:boolean}) {
  const stats=run.summary;
  return <>
    <MetricsRow metrics={{[saved ? "updated" : "update"]:stats.update,[saved ? "added" : "add"]:stats.add,
      unchanged:stats.unchanged,skipped:stats.skip,blocked:stats.blocked,links_added:stats.links_added,links_removed:stats.links_removed,
      answer_rechecks:stats.targets}} />
    {stats.blocked>0 && <p className="result-bad">Resolve blocked pages or leave them out before applying this batch.</p>}
    {stats.skip>0 && <p className="small">New pages are excluded. Check the indexing goal before including them.</p>}
    {stats.evidence_pages>0 && <p className="small">Revisit firsthand evidence on {quantity(stats.evidence_pages,"changed page")}.
      {stats.targets>0 && <> <Link href={rootPath(run.site_url,"visibility/coverage")}>Review the answer map →</Link></>}</p>}
  </>;
}

function Apply({batch,run,done}:{batch:Batch;run:Run;done:(id:string)=>void}) {
  const save=useAction();
  const total=run.summary.add+run.summary.update;
  if (!total || run.summary.blocked) return null;
  return <form onSubmit={save.submit(async()=>{
    const response=await workspace<{run:Receipt}>("apply_inventory",{...batch,digest:run.digest});
    done(response.run.id);
  })}>
    <label className="inline-check"><input type="checkbox" required />I reviewed all {quantity(total,"page change")} in this batch, including any link removals.</label>
    <button disabled={save.busy}>{save.busy ? "Applying…" : "Apply inventory update"}</button>{save.status}
  </form>;
}

export function Comparison({site,item,done}:{site:string;item:Batch|string;done:(id:string)=>void}) {
  const [offset,change]=useState(0);
  const [state,set]=useState("");
  const saved=typeof item==="string";
  const {data,error,reload}=useData<Details & {run:Run|Receipt}>(saved ? "get_inventory_update" : "plan_inventory",{
    ...(saved ? {site_url:site,id:item} : item),offset,limit:10,state:state || undefined,
  });
  const run=data?.run;
  const review=useRef<HTMLElement>(null);
  const revealed=useRef(false);
  useLayoutEffect(()=>{
    if (revealed.current || (!run && !error)) return;
    revealed.current=true;
    review.current?.scrollIntoView({block:"start"});
  },[run,error]);
  return <section className="card" id="inventory-review" ref={review}>
    <div className="card-head"><h2>{saved ? "Saved inventory update" : "Inventory preview"}</h2>
      <select className="compact-select" value={state} aria-label="Inventory change filter" onChange={e=>{set(e.target.value);change(0);}}>
        <option value="">All observations</option>
        {STATES.map(value=><option key={value} value={value}>{pretty((saved ? applied : names)[value])}</option>)}
      </select>
    </div>
    {!data || !run ? <Progress error={error} retry={reload}/> : <>
      <p><strong>{run.label}</strong> · Observed {when(run.observed_at)}{"applied_at" in run && " · Saved "+when(run.applied_at)}</p>
      <Impact run={run} saved={saved} />
      <details><summary>Scope of this update</summary><p>{data.coverage}</p></details>
      <h3>{quantity(data.total,"matching observation")}</h3>
      {data.rows.map(row=><Change key={row.url} site={site} item={row} saved={saved} />)}
      <Pages offset={offset} next={data.next} step={10} change={change} />
      {!saved && <Apply key={run.digest} batch={item} run={run} done={done}/>}
    </>}
  </section>;
}
