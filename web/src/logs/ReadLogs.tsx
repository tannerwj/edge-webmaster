import { useState } from "react";
import { summarize,type Export,type Format,type Counters } from "../../../src/logs/aggregate";
import type { Header, ScopePage } from "../../../src/logs/model";
import { CopyButton } from "../components/CopyButton";
import { field, useData, workspace } from "../sites/client";
import { count, DataTable, MetricsRow } from "../sites/Numbers";
import { Progress, quantity, useAction } from "../sites/shared";

type Results=Awaited<ReturnType<typeof summarize>>;
type Reviewed={revision:number;digest:string;identical:boolean;previous:Counters|null;matched_requests:number};
type Props={site:string;done:(item:Header)=>void};

async function *stream(file:File) {
  const reader=file.stream().getReader();
  try {
    while (true) {
      const {value,done}=await reader.read();
      if (done) return;
      yield value;
    }
  } finally { await reader.cancel(); }
}

function Confirm({site,done,aggregate}:{aggregate:Export}&Props) {
  const [review,set]=useState<Reviewed>();
  const check=useAction();
  const save=useAction();
  const body={site_url:site,aggregate};
  if (!review) return <>
    <p className="small">Send the counts, known client labels and numeric page references to the workspace for validation.</p>
    <button disabled={check.busy} onClick={()=>void check.run(async()=>{
      set(await workspace<Reviewed>("preview_logs",body));
    })}>Validate counts</button>
    {check.status}
  </>;
  if (review.identical) return <p role="status">These counts already match the saved day.</p>;
  return <form onSubmit={save.submit(async()=>{
    const {saved}=await workspace<{saved:Header}>("import_logs",{...body,digest:review.digest,revision:review.revision});
    done(saved);
  })}>
    <p>{count(review.matched_requests)} requests matched the page list. All agents with access to this site can read the saved counts.</p>
    {review.previous && <>
      <h3>Replacing revision {review.revision}</h3>
      <MetricsRow metrics={aggregate.totals} previous={review.previous} />
      <label className="inline-check"><input type="checkbox" required />Replace the entire saved day with these counts. Previous revisions remain available.</label>
    </>}
    <button disabled={save.busy}>{review.previous ? "Save corrected day" : "Save log summary"}</button>
    {save.status}
  </form>;
}

function Local({scope,result,done}:{scope:ScopePage;result:Results;done:Props["done"]}) {
  const [complete,set]=useState(false);
  const {aggregate,stats}=result;
  const eligible=!stats.invalid && aggregate.day<new Date().toISOString().slice(0,10);
  return <section className="card" id="local-log-counts">
    <h2>Local counts</h2>
    <p>{aggregate.day} UTC · {count(stats.lines)} lines · {count(stats.invalid)} invalid · {count(stats.other_host)} other hosts · {count(stats.other_day)} other dates · {count(stats.other_method)} other methods</p>
    <MetricsRow metrics={aggregate.totals} />
    {!aggregate.totals.requests ? <p role="alert">No eligible requests. Check the format, date, host and time zone.</p> : <>
      <h3>Reported clients</h3>
      <DataTable rows={aggregate.agents} />
      <p className="small">Client labels and referring hosts are self-reported. These counts include automated traffic and repeat requests.</p>
      <details><summary>{quantity(aggregate.pages.length,"matched page")}</summary>
        <DataTable rows={aggregate.pages.map(({index,...p})=>({path:scope.paths[index]!,...p}))} /></details>
      <details><summary>Inspect the outgoing data</summary><pre>{JSON.stringify({...aggregate,complete},null,2)}</pre></details>
      {eligible ? <label className="inline-check"><input type="checkbox" checked={complete} onChange={e=>set(e.target.checked)} />This file covers the whole UTC day</label> :
        <p className="small muted">Partial sample. Only finished days with no malformed rows can be marked complete.</p>}
      <Confirm key={String(complete)} site={scope.site_url} done={done} aggregate={{...aggregate,complete}}/>
    </>}
  </section>;
}

function FileInput({scope,done}:{scope:ScopePage;done:Props["done"]}) {
  const [result,set]=useState<Results>();
  const [format,select]=useState<Format>("json");
  const run=useAction();
  const yesterday=new Date(Date.now()-86400000).toISOString().slice(0,10);
  return <>
    <section className="card">
      <h2>Read server logs</h2>
      <p>The browser reads one plain text file locally. Only summary counts and known labels can leave this device. Review the data before sending it.</p>
      <details><summary>Supported formats and scope</summary>
        <p>Use UTF-8 text, one request per line. Count GET and HEAD requests with a status from 200 to 599. Include an explicit time zone.</p>
        <p>For JSON, include timestamp, host, path, method, status, user_agent and referrer. Use empty strings for missing header values. For Cloudflare use Logpush HTTP requests with RFC 3339 timestamps. Combined logs require a dedicated file for this site.</p>
        <p>Only {quantity(scope.total,"public path")} from the inventory can have page detail. {scope.limited && "Limited to the 200 highest priority records. "}Other requests count toward site totals.</p>
        <CopyButton label="Copy page list for offline use" value={JSON.stringify(scope)}/>
      </details>
      <form onChange={()=>set(undefined)} onSubmit={run.submit(async form=>{
        set(undefined);
        const file=form.get("log");
        if (!(file instanceof File) || !file.size || file.size>512000000) throw new Error("Choose one nonempty log file up to 512 MB. For larger files use the offline reader.");
        const data=await summarize(stream(file),scope,field(form,"day"),format);
        set(data);
        requestAnimationFrame(()=>document.getElementById("local-log-counts")?.scrollIntoView({block:"start"}));
      })}>
        <fieldset className="log-inputs" disabled={run.busy}>
          <div className="site-fields">
            <label>Log format<select value={format} onChange={e=>select(e.target.value as Format)}>
              <option value="json">JSON lines</option>
              <option value="cloudflare">Cloudflare Logpush</option>
              <option value="combined">Apache Combined</option>
            </select></label>
            <label>UTC day<input type="date" name="day" required defaultValue={yesterday} max={new Date().toISOString().slice(0,10)}/></label>
          </div>
          {format==="combined" && <label className="inline-check"><input type="checkbox" required/>Only {new URL(scope.site_url).hostname} appears in this file</label>}
          <label>Local access log<input name="log" type="file" required /></label>
          <button>{run.busy ? "Reading locally…" : "Count locally"}</button>
        </fieldset>
        {run.status}
      </form>
    </section>
    {result && <Local result={result} scope={scope} done={done}/>}
  </>;
}

export function ReadLogs({site,done}:Props) {
  const {data,error,reload}=useData<ScopePage>("log_scope",{site_url:site,limit:200});
  return data ? <FileInput scope={data} done={done}/> : <Progress error={error} retry={reload}/>;
}
