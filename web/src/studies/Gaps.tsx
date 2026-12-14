import { useState } from "react";
import { GAP_VIEWS,type Gap,type GapReport,type GapView,type Observed } from "../../../src/studies/gap-model";
import { CopyButton } from "../components/CopyButton";
import { Link } from "../components/nav";
import { useData } from "../sites/client";
import { count,rate } from "../sites/Numbers";
import { Pages,Progress,quantity } from "../sites/shared";
import { evidence,lab } from "../visibility/shared";

const titles={
  all:"All complete groups",lost:"Cited, others chosen",cited:"Cited without recommendation",
  mixed:"Inconsistent recommendations",sensitive:"Sensitive to one day",decline:"Recommendation losses",gain:"Recommendation gains",
};
const labels={both:"Both",cited_only:"Cited only",chosen_only:"Recommended only",neither:"Neither"};
const parts=Object.keys(labels) as (keyof typeof labels)[];

function Outcomes({row}:{row:Observed}) {
  return <div className="study-breakdown">
    <svg viewBox={"0 0 "+row.samples+" 1"} preserveAspectRatio="none" aria-hidden="true" height="12" width="100%">
      {parts.map((key,i)=><rect key={key} x={parts.slice(0,i).reduce((n,k)=>n+row[k],0)}
        width={row[key]} height="1" className={key}/>)}
    </svg>
    <div>{parts.map(key=><span key={key}><i className={key}/>{labels[key]} <b>{row[key]}</b></span>)}</div>
  </div>;
}

function points(x:number) { return (x>0 ? "+" : "")+count(x*100); }

function Movement({gap}:{gap:Gap}) {
  const {current:c,previous:p,change,change_without_day:range}=gap;
  return <>
    <p><strong>{rate(c.recommendation_rate)}</strong> recommended · {c.recommended}/{c.samples} answers · {c.days_recommended}/{c.days} days
      {p && change!==null && <> · Previously {rate(p.recommendation_rate)} ({p.recommended}/{p.samples}) · {points(change)} pp</>}</p>
    <Outcomes row={c}/>
    {range ? <p><strong>{gap.sensitive ? "Sensitive to one day" : change===0 ? "No change" : "Direction holds"}</strong> · Removing a single day gives a change of {points(range.low)} to {points(range.high)} percentage points.</p> :
      <small>{!p ? "No complete comparison group." : "A day check needs two observed days per period."}
        {c.without_day && <> Excluding one current day gives {rate(c.without_day.low)} to {rate(c.without_day.high)} recommended.</>}</small>}
  </>;
}

function Case({gap,site}:{gap:Gap;site:string}) {
  const {question:q,target:t,current:c}=gap;
  return <article className="lab-item">
    <small>{[t.engine,t.model || "Unspecified version",t.channel,q.market,q.language,"Intent "+q.intent+"/5"].filter(Boolean).join(" · ")}</small>
    <h3>{q.question}</h3>
    <Movement gap={gap}/>
    {c.cited_only>0 && <p>{quantity(c.cited_only,"answer")} cited the site without recommending the brand. {c.cited_but_lost ? <>Other brands were recommended in {c.cited_but_lost} of those across {quantity(c.days_lost,"day")}.</> : "None recommended another brand."}</p>}
    {c.leaders.map(peer=><p key={peer.name}><strong>{peer.name}</strong> ranked first in {quantity(peer.answers,"answer")} on {quantity(peer.days,"day")}. <Link href={evidence(site,peer.answer_id)}>Inspect example →</Link></p>)}
    <div className="row">
      {!c.leaders.length && <Link href={evidence(site,c.example_id)}>Inspect example →</Link>}
      {c.chosen_id && c.chosen_id!==c.example_id && <Link href={evidence(site,c.chosen_id)}>Compare a recommendation →</Link>}
      <Link href={lab(site,"coverage/"+q.id)}>Current page evidence →</Link>
    </div>
  </article>;
}

export function Gaps({query}:{query:object}) {
  const [view,choose]=useState<GapView>("all");
  const [offset,move]=useState(0);
  const {data,error,reload}=useData<GapReport>("study_gaps",{...query,view,offset,limit:5});
  if (!data) return <Progress error={error} retry={reload}/>;
  const {current,previous}=data.dates;
  return <section className="card">
    <div className="card-head"><h2>Where buyers see another choice</h2>
      <CopyButton label="Copy this page" value={JSON.stringify(data,null,2)}/></div>
    <p>{data.brand} · {data.included}/{data.expected} complete groups · {data.paired} comparable</p>
    <small>{current.start_date} – {current.end_date} compared with {previous.start_date} – {previous.end_date} · UTC</small>
    <p>{quantity(data.counts.lost,"group")} with at least one citation where only competitors were recommended · {data.counts.sensitive} sensitive to a single day</p>
    {data.profile_changed && <p className="result-bad">The brand list has changed. Recheck the answer classifications.</p>}
    <details><summary>How to read the results</summary>{data.notes.map(note=><p key={note}>{note}</p>)}</details>
    <label>Show groups<select aria-label="Show groups" value={view} onChange={e=>{choose(e.target.value as GapView);move(0);}}>
      {GAP_VIEWS.map(key=><option key={key} value={key}>{titles[key]} ({data.counts[key]})</option>)}
    </select></label>
    {data.items.map(g=><Case gap={g} site={data.site_url} key={JSON.stringify([g.question.id,g.target])}/>)}
    {!data.items.length && <p>No complete groups in this view. Check the sampling plan or change the filter.</p>}
    <Pages offset={offset} step={5} next={data.next} change={move}/>
  </section>;
}
