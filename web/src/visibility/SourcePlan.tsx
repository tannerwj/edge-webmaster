import { useState } from "react";
import type { Choice, Goal, SourcePlan } from "../../../src/planning/model";
import { Link } from "../components/nav";
import { CopyButton } from "../components/CopyButton";
import { External } from "../sites/FindingView";
import { field, lines, workspace } from "../sites/client";
import { quantity, useAction } from "../sites/shared";
import { rate } from "../sites/Numbers";
import { evidence, lab } from "./shared";
import type { Filters } from "./Filters";

function Step({ row, site, index, omit }: { row:Choice; site:string; index:number; omit:()=>void }) {
  return <div className="lab-item">
    <div className="card-head"><h3>{index}. {row.host}</h3>
      <span className="pill pill-info">+{rate(row.added_share)} of matched weight</span>
    </div>
    <External url={row.url} />
    <p className="small">{quantity(row.citations,"answer")} across {quantity(row.days,"day")} · {row.new_answers} newly covered · {quantity(row.new_questions,"new question")}</p>
    <div className="plan-progress" title={"Cumulative coverage "+rate(row.cumulative_share)}>
      <span style={{width:Math.max(0,row.cumulative_share-row.added_share)*100+"%"}} />
      <span style={{width:row.added_share*100+"%"}} />
    </div>
    <p className="small">{rate(row.cumulative_share)} cumulative · Effort {row.effort}/5 {row.estimated && "(default)"} · Cost {row.cost ?? "unknown"}</p>
    {row.recommendations.length>0 && <small>Recommended in these answers · {row.recommendations.map(v=>v.name+" ("+v.answers+")").join(", ")}</small>}
    <details>
      <summary>Inspect newly covered answers</summary>
      {row.examples.map(e=><p key={e.id}><Link href={evidence(site,e.id)}>{e.engine} · {e.question}</Link></p>)}
    </details>
    <div className="row">
      <Link href={lab(site,"evidence")+"?source="+encodeURIComponent(row.url)}>Verify this source →</Link>
      <button type="button" className="ghost btn-small" onClick={omit}>Exclude host</button>
    </div>
  </div>;
}

function Result({ data,omit }: { data:SourcePlan; omit:(host:string)=>void }) {
  const { totals:t,pool:p,sample:s,site_url } = data;
  return <>
    <div className="card-head"><h3>Research shortlist</h3>
      <CopyButton label="Copy plan JSON" value={JSON.stringify(data,null,2)} />
    </div>
    <dl className="metrics-row">
      <div><dt>Weighted coverage</dt><dd>{rate(t.share)}</dd></div>
      <div><dt>Answers covered</dt><dd>{t.covered} / {s.matched}</dd></div>
      <div><dt>Questions reached</dt><dd>{t.questions} / {s.matched_questions}</dd></div>
      <div><dt>Known cost</dt><dd>{t.known_cost}</dd><small>{t.unknown_cost} unknown</small></div>
      <div><dt>Effort</dt><dd>{t.effort} / {data.limits.max_effort}</dd><small>{quantity(t.estimated_effort,"default estimate")}</small></div>
    </dl>
    <p>{quantity(s.matched,"matching answer")} including {s.without_external} without external citations. Counted each answer once across the shortlist, removing {quantity(t.overlap,"overlapping citation")}.</p>
    {!s.matched && <p>Review answers or widen the filters. Only active questions are included.</p>}
    {s.matched>0 && !data.selected.length && <p>No external source is eligible under these limits. Review the estimates and excluded hosts.</p>}
    <small>{quantity(s.total,"observation")} · {s.unreviewed} unreviewed · {s.recheck} pending brand recheck · {p.eligible} of {p.external} external URLs eligible</small>
    <p className="small">{quantity(p.missing_cost,"missing cost")} · {p.too_few_days} below the day minimum · {p.over_limit} over budget · {p.host_excluded} excluded by host</p>
    {p.unknown_examples.length>0 && <details><summary>Sources needing estimates</summary>
      <p>Set effort and cost in Cited pages, then rebuild this plan.</p>
      {p.unknown_examples.map(url=><p key={url}><External url={url} /></p>)}
    </details>}
    {data.limited.map(note=><p key={note} role="status">{note}</p>)}
    <details><summary>How this shortlist was chosen</summary>
      <p>{data.strategy==="exact" ? "Compared feasible combinations to maximize weighted coverage." :
        "Compared two greedy selections, one by coverage gained and one by gain relative to the limits. A better combination may exist."}</p>
      <p>{data.methodology}</p></details>
    {data.selected.map((row,i)=><Step key={row.url} row={row} site={site_url} index={i+1} omit={()=>omit(row.host)} />)}
    {data.uncovered.length>0 && <details><summary>Questions with uncovered answers</summary>
      {data.uncovered.map(row=><p key={row.prompt_id}>
        <Link href={lab(site_url,"coverage/"+row.prompt_id)}>{row.question}</Link> · {quantity(row.answers,"uncovered answer")} ·
        {" "}<Link href={evidence(site_url,row.example)}>Read one</Link>
      </p>)}
    </details>}
  </>;
}

export function SourcePlanner({ filters }: { filters: Filters }) {
  const [data,show] = useState<SourcePlan>();
  const [goal,choose] = useState<Goal>("missed");
  const [excluded,exclude] = useState("");
  const { submit,busy,status } = useAction();
  return <details className="card source-planner">
    <summary>Plan source research</summary>
    <p>Choose a set of cited URLs to investigate. Each answer can increase coverage once. Estimates are for research and fact checking. This preview never spends funds or contacts publishers.</p>
    <form onChange={()=>show(undefined)} onSubmit={submit(async form=>{
      show(undefined);
      const read = (name:string)=>Number(field(form,name));
      const max_cost = field(form,"cost");
      const result = await workspace<SourcePlan>("source_plan",{
        ...filters,goal,competitor:field(form,"competitor"),min_intent:read("intent"),min_days:read("days"),
        max_cost:max_cost ? Number(max_cost) : undefined,max_sources:read("sources"),max_effort:read("effort"),
        one_per_host:form.has("unique"),exclude_hosts:lines(excluded),
      });
      show(result);
    })}>
      <fieldset disabled={busy}>
        <legend>Selection and limits</legend>
        <div className="site-fields">
          <label>Answer selection<select value={goal} onChange={e=>choose(e.target.value as Goal)}>
            <option value="missed">Recommended another brand only</option>
            <option value="not_chosen">Didn’t recommend us</option>
            <option value="all">All answers with current brand matches</option>
          </select></label>
          {goal!=="all" && <label>Specific competitor<input name="competitor" placeholder="Any competitor" maxLength={100} /></label>}
          <label>Minimum intent<input type="number" required min={1} max={5} name="intent" defaultValue={3} /></label>
          <label>Minimum days cited<input type="number" required min={1} max={365} name="days" defaultValue={1} /></label>
          <label>Maximum sources<input type="number" required min={1} max={10} name="sources" defaultValue={5} /></label>
          <label>Effort budget<input type="number" required min={1} max={50} name="effort" defaultValue={12} /></label>
          <label>Cost cap<input type="number" name="cost" min={0} max={1e9} step="0.01" placeholder="No cap" /></label>
        </div>
        <small>Use one currency. A cost cap excludes sources without a saved cost. An unscored source uses 3 effort points.</small>
        <label className="inline-check"><input type="checkbox" name="unique" defaultChecked />One source per hostname</label>
        <label>Excluded hosts, one per line<textarea value={excluded} onChange={e=>exclude(e.target.value)} placeholder="example.org" rows={2} /></label>
        <button disabled={busy}>{busy ? "Comparing sources…" : "Build shortlist"}</button>
      </fieldset>
      {status}
    </form>
    {data && <Result data={data} omit={host=>{exclude([...lines(excluded),host].join("\n"));show(undefined);}} />}
  </details>;
}
