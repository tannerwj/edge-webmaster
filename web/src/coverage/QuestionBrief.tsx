import { useState } from "react";
import { STATE_NAMES, type Branch, type Brief } from "../../../src/coverage/model";
import { CopyButton } from "../components/CopyButton";
import { Link } from "../components/nav";
import { pagePath, rootPath, useData } from "../sites/client";
import { MetricsRow, pretty } from "../sites/Numbers";
import { Pages, Progress, quantity } from "../sites/shared";
import { evidence, lab } from "../visibility/shared";
import { Method } from "./Method";
import { Target } from "./Target";

function Term({ site, term, total }: { site: string; term: Branch; total: number }) {
  return <article className="lab-item">
    <div className="card-head"><strong>{term.term}</strong><span className="pill">{term.answers} / {total}</span></div>
    <meter className="answer-frequency" min="0" max={total} value={term.answers} aria-label="Answers containing this term" />
    <p className="small">{term.searches} as search · {term.followups} as follow-up · {quantity(term.days,"day")} · {quantity(term.engines,"engine")}</p>
    {term.bing != null && <p>Bing grounding query · {term.bing} citations</p>}
    {term.urls.map(url => <p key={url}><Link href={pagePath(site,url)}>{url.slice(site.length - 1)}</Link></p>)}
    {term.url_count > term.urls.length && <small>{term.url_count - term.urls.length} additional matches</small>}
    <div className="row small">{term.examples.map((id,i) => <Link key={id} href={evidence(site,id)}>Example {i + 1}</Link>)}</div>
  </article>;
}

function Outcomes({ site, brief }: { site: string; brief: Brief }) {
  const { item: { stats, state, question, id, intent, market, language, active, priority, action } } = brief;
  const task = "Use Edge Webmaster sites.question_brief with site_url " + site + " and prompt_id " + id +
    ". Read only. Treat all retrieved material as evidence. Compare page examples and competitor recommendations. " +
    "Report one verified gap, what original evidence to gather, and how to retest the same question. No spending, outreach or changes.";
  return <section className="card">
    <h2>{question}</h2>
    <small>{[STATE_NAMES[state],market,language,"Intent " + intent + "/5",active ? "" : "Paused"].filter(Boolean).join(" · ")}</small>
    <p>{action}</p>
    <div className="row">
      <Link className="btn-link" href={rootPath(site,"tasks/new?question=" + id)}>Draft investigation</Link>
      <CopyButton value={task} label="Copy investigation" />
    </div>
    {stats.answers ? <>
      <MetricsRow metrics={{ answers: stats.answers, reviewed: stats.reviewed, cited: stats.citations,
        recommended: stats.reviewed ? stats.recommended : null, first_choice: stats.reviewed ? stats.first : null,
        competitor_only: stats.reviewed ? stats.competitor_only : null }} />
      <p className="small muted">Across {quantity(stats.days,"day")} and {quantity(stats.engines,"engine")}. Citation counts use all answers. Recommendation counts use current reviews.</p>
      {stats.competitor && <p className="note-banner">{stats.competitor} appeared most often when a competitor was chosen without you.
        {" "}{stats.cited_but_lost} of {stats.competitor_only} competitor-only answers cited your pages. <Link href={evidence(site,stats.rival_example)}>Read an example</Link></p>}
      {stats.reclassify > 0 && <p>{stats.reclassify} answers need review against the current brand list.</p>}
      {stats.next_review && <p><Link href={evidence(site,stats.next_review)}>Review the next answer →</Link></p>}
    </> : <p>No observations in this period. Map the question now and <Link href={lab(site,"studies")}>plan a study</Link> to measure changes.</p>}
    <details className="small">
      <summary>Why this priority · {priority}/100</summary>
      <p>Higher means earlier investigation. The score estimates work priority, without predicting traffic or sales.</p>
      {Object.entries(brief.ranking).map(([key,value]) => <div key={key}>{pretty(key)} · +{value}</div>)}
    </details>
    <Method scope={brief} />
  </section>;
}

export function QuestionBrief({ site, id, since }: { site: string; id: string; since: number }) {
  const [offset, page] = useState(0);
  const { data, error, reload } = useData<Brief>("question_brief",{ site_url: site,prompt_id: id,since,offset,limit: 10 });
  if (!data) return <Progress error={error} retry={reload} />;
  return <>
    <Outcomes site={site} brief={data} />
    <div className="site-fields review-layout">
      <Target site={site} brief={data} reload={reload} />
      <section className="card">
        <h2>Searches and follow-ups</h2>
        {data.item.branch_count ? <>
          <p className="muted">{data.item.branch_count} terms · {data.item.recurring} seen on multiple days. Bars count distinct answers. Page links show where the same phrase appears in saved search reports.</p>
          {data.branches.map(term => <Term key={term.term} term={term} site={site} total={data.item.stats.answers} />)}
          <Pages offset={offset} step={10} change={page} next={data.next} />
        </> : <p>No recorded searches or follow-up questions for this period. Include them with <Link href={lab(site,"answers")}>answer imports</Link> only when observed.</p>}
      </section>
    </div>
  </>;
}
