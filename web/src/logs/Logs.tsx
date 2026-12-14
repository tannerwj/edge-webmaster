import { useState } from "react";
import type { Analysis,Header } from "../../../src/logs/model";
import { Link } from "../components/nav";
import { pagePath,rootPath,useData } from "../sites/client";
import { count, DataTable, MetricsRow } from "../sites/Numbers";
import { Pages, Progress, quantity,when } from "../sites/shared";
import { ReadLogs } from "./ReadLogs";

function History({site,day,open}:{site:string;day?:string;open:(item:Header)=>void}) {
  const [offset,set]=useState(0);
  const {data,error,reload}=useData<{days:Header[];next:number|null}>("list_log_days",{site_url:site,day,offset,limit:10});
  return <section className="card">
    <h2>{day ? "Revision history" : "Saved log days"}</h2>
    {!data ? <Progress error={error} retry={reload} /> : <>
      {!data.days.length && <p>No access logs saved here yet.</p>}
      {data.days.map(row=><div className="map-line" key={row.day+row.revision}>
        <div><strong>{row.day} UTC</strong> · {row.complete ? "Complete" : "Partial"}
          <small>{count(row.totals.requests)} requests · {count(row.totals.server_errors)} server errors · Revision {row.revision}</small></div>
        <button className="ghost btn-small" onClick={()=>open(row)}>{day ? "View revision "+row.revision : "Open "+row.day}</button>
      </div>)}
      <Pages offset={offset} next={data.next} step={10} change={set}/>
    </>}
  </section>;
}

function Report({site,item}:{site:string;item:Header}) {
  const [offset,set]=useState(0);
  const {data,error,reload}=useData<Analysis>("log_report",{site_url:site,day:item.day,revision:item.revision,offset,limit:10});
  return <section className="card" id="saved-log-counts">
    <h2>Access logs · {item.day} UTC</h2>
    {!data ? <Progress error={error} retry={reload} /> : <>
      <p>{item.format} · Revision {item.revision} · Saved {when(item.imported_at)}</p>
      <MetricsRow metrics={data.current.totals} previous={data.previous?.totals} />
      <p className="small">{data.coverage}</p>
      <h3>Reported clients</h3>
      <DataTable rows={data.current.agents} />
      <h3>{quantity(data.total,"matched page")}</h3>
      {data.current.pages.map(p=><div className="map-line" key={p.page}>
        <div><Link href={pagePath(site,p.page)}>{new URL(p.page).pathname}</Link>
          <small>{count(p.requests)} requests · {count(p.server_errors)} server errors · {count(p.missing)} missing</small>
          <small>{count(p.ai_requests)} AI requests · {count(p.ai_errors)} AI errors · {count(p.ai_referrals)} AI referrals</small>
        </div>
      </div>)}
      <Pages offset={offset} step={10} next={data.next} change={set}/>
      <Link href={rootPath(site,"reports?source=logs")}>Refresh the latest day in Reports →</Link>
    </>}
  </section>;
}

export function Logs({site}:{site:string}) {
  const [item,set]=useState<Header>();
  const [version,refresh]=useState(0);
  function show(record:Header) {
    set(record);
    requestAnimationFrame(()=>document.getElementById("saved-log-counts")?.scrollIntoView({block:"start"}));
  }
  return <>
    <div className="card-head"><Link href={rootPath(site,"reports")}>← Reports</Link>
      <Link href={rootPath(site,"pages")}>Page inventory →</Link></div>
    <ReadLogs key={version} site={site} done={record=>{refresh(n=>n+1);show(record);}}/>
    {item && <>
      <Report key={item.digest+item.revision} item={item} site={site}/>
      <History key={item.day+version} site={site} open={show} day={item.day}/>
    </>}
    <History key={"list"+version} site={site} open={show}/>
  </>;
}
