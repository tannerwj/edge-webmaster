import { useState } from "react";
import { STATE_NAMES, STATES, type Coverage, type SummaryRow } from "../../../src/coverage/model";
import { Method } from "./Method";
import { Link, navigate } from "../components/nav";
import { rootPath, useData } from "../sites/client";
import { Pages, Progress, quantity } from "../sites/shared";
import { lab } from "../visibility/shared";
import { QuestionBrief } from "./QuestionBrief";

function Row({ item, path, suffix }: { item: SummaryRow; path: string; suffix: string }) {
  const stats = item.stats;
  return <article className="finding">
    <div className="finding-heading">
      <span className="priority" aria-label={"Priority " + item.priority}>{item.priority}</span>
      <div>
        <small>{[STATE_NAMES[item.state], item.market, item.language, "Intent " + item.intent + "/5"].filter(Boolean).join(" · ")}</small>
        <h3><Link href={path + "/" + item.id + suffix}>{item.question}</Link></h3>
      </div>
    </div>
    <p>{item.action}</p>
    {item.url && <p className="small muted">{item.state === "candidate" ? "Suggested" : "Selected"} · {item.url}</p>}
    <div className="property-tags">
      <span>{stats.answers ? quantity(stats.answers,"answer") : "No answers in this window"}</span>
      {stats.reviewed > 0 && <span>Recommended in {stats.recommended} of {stats.reviewed} reviewed</span>}
      {stats.cited_but_lost > 0 && <span>Cited, competitor chosen · {stats.cited_but_lost}</span>}
      {item.recurring > 0 && <span>{quantity(item.recurring,"recurring term")}</span>}
      {item.matched_queries > 0 && <span>{item.matched_queries} matched in reports</span>}
    </div>
  </article>;
}

function Overview({ site, since, suffix }: { site: string; since: number; suffix: string }) {
  const [state,filter] = useState("all");
  const [search,edit] = useState("");
  const [offset,page] = useState(0);
  const { data, error, reload } = useData<Coverage>("answer_coverage", { site_url: site, state, since, search, offset, limit: 10 });
  const path = lab(site,"coverage");
  return <section className="card">
    <div className="card-head"><h2>Buyer questions</h2><Link href={lab(site,"questions")}>Manage questions</Link></div>
    <p className="muted">Which page answers each question, and what can the buyer verify? Priority combines intent, missing evidence, repeated searches and competing recommendations.</p>
    <input type="search" placeholder="Filter by question or topic" aria-label="Filter by question or topic"
      value={search} onChange={e => { edit(e.target.value); page(0); }} />
    {data ? <>
      <div className="queue-options" role="group" aria-label="Filter answer map">
        <button className="ghost" aria-pressed={state === "all"} onClick={() => { filter("all"); page(0); }}>All <strong>{data.total}</strong></button>
        {STATES.map(key => <button key={key} className="ghost" aria-pressed={key === state} onClick={() => { filter(key); page(0); }}>
          {STATE_NAMES[key]} <strong>{data.totals[key]}</strong>
        </button>)}
      </div>
      <Method scope={data} />
      {data.total === 0 && !search && <p>Start by <Link href={lab(site,"questions")}>adding buyer questions</Link> and <Link href={rootPath(site,"pages")}>recording your pages</Link>. You can map them before you have traffic.</p>}
      {!data.matched && (!!search || !!data.total) && <p className="muted">No questions match this filter.</p>}
      {data.questions.map(q => <Row key={q.id} item={q} path={path} suffix={suffix} />)}
      <Pages offset={offset} step={10} next={data.next} change={page} />
    </> : <Progress error={error} retry={reload} />}
  </section>;
}

export function AnswerMap({ site, id }: { site: string; id?: string }) {
  const selected = Number(new URLSearchParams(location.search).get("days"));
  const choices = [7,28,90,180,365];
  const days = choices.includes(selected) ? selected : 90;
  const [now] = useState(() => Math.floor(Date.now()/1000));
  const since = now + 1 - days * 86400;
  const suffix = "?days=" + days;
  const path = lab(site,"coverage");
  return <>
    <div className="card-head answer-window">
      {id ? <Link href={path + suffix}>← Answer map</Link> : <h2>Answer map</h2>}
      <select aria-label="Answer window" className="compact-select" value={days}
        onChange={e => navigate(path + (id ? "/" + encodeURIComponent(id) : "") + "?days=" + e.target.value)}>
        {choices.map(d => <option value={d} key={d}>Last {d} days</option>)}
      </select>
    </div>
    {id ? <QuestionBrief site={site} id={id} since={since} /> : <Overview site={site} since={since} suffix={suffix} />}
  </>;
}
