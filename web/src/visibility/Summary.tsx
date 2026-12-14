import { useState } from "react";
import type { Analysis, matchedCohorts } from "../../../src/visibility/metrics";
import type { Finding } from "../../../src/signals/search";
import type { RefreshResult } from "../../../src/signals/model";
import { Link } from "../components/nav";
import { CopyButton } from "../components/CopyButton";
import { rootPath, useData, workspace, type Context } from "../sites/client";
import { DataTable, rate } from "../sites/Numbers";
import { FindingView } from "../sites/FindingView";
import { Progress, quantity, useAction } from "../sites/shared";
import { evidence, lab } from "./shared";
import { useFilters, type Filters } from "./Filters";

type Dashboard = Analysis & { recheck: number; methodology: string; limited: boolean; opportunities: Finding[] };
type Comparison = ReturnType<typeof matchedCohorts> & { recheck: number; limited: boolean; methodology: string };

function Start({ site }: { site: Context }) {
  return <section className="card lab-start">
    <div className="provider-label">AI visibility</div>
    <h2>Which answers lead people to {site.name}?</h2>
    <p>Track real customer questions. See how often an engine cites the site, mentions the brand and recommends it.</p>
    <ol>
      <li><Link href={lab(site.site_url, "questions")}>Choose questions</Link> from your audience and topics.</li>
      <li><Link href={lab(site.site_url, "answers")}>Import answers</Link> or <Link href={lab(site.site_url, "runs")}>authorize API runs</Link> across several days.</li>
      <li>Review the answers, tag the evidence and save a baseline before making changes.</li>
    </ol>
    <CopyButton label="Copy research brief" value={`Read sites.get_context({site_url:"${site.site_url}"}). Propose a test set of buyer questions from real customer needs. Keep branded comparisons separate. Explain each question's market and purchase intent. Show the draft first and do not spend money.`} />
  </section>;
}

const metrics = [
  ["Site cited", "citation_rate", "citations", "answers"], ["Brand mentioned", "mention_rate", "mentions", "answers"],
  ["Recommended", "recommendation_rate", "recommendations", "reviewed"], ["First choice", "first_rate", "first", "reviewed"],
] as const;

function Scoreboard({ data, site_url }: { data: Dashboard; site_url: string }) {
  const s = data.summary;
  return <section className="card">
    <div className="card-head"><h2>Brand visibility</h2>
      <Link href={lab(site_url, "answers") + "?unreviewed=1"}>{s.answers - s.reviewed} awaiting review →</Link></div>
    <p className="muted">{quantity(s.answers, "answer")} · {quantity(s.prompts, "question")} · {quantity(data.engines.length, "engine")} · {quantity(data.source_count, "source URL")}</p>
    <dl className="metrics-row">{metrics.map(([name, metric, amount, total]) =>
      <div key={metric}><dt>{name}</dt><dd>{rate(s[metric])}</dd>
        <small>{s[amount]} of {total === "reviewed" ? s[total] + " reviewed" : quantity(s[total], "answer")}</small></div>)}</dl>
    <small>{s.reviewed > 0 && <>Giving each reviewed question equal weight, the recommendation rate is {rate(s.balanced_rate)}. </>}
      {data.limited && "Showing the latest 500 matching answers. "}Unreviewed answers are excluded from recommendation rates.</small>
  </section>;
}

function Timeline({ trend }: { trend: Analysis["trend"] }) {
  const [metric, choose] = useState<typeof metrics[number][1]>("mention_rate");
  if (trend.length < 2) return null;
  return <figure className="card trend">
    <figcaption><h2>Change by observation day</h2>
      <select value={metric} aria-label="Visibility metric" onChange={e => choose(e.target.value as typeof metric)}>
        {metrics.map(([label, value]) => <option key={value} value={value}>{label}</option>)}</select></figcaption>
    <div className="bars" role="img" aria-label="Daily rates from zero to 100 percent. The data table lists each day.">
      {trend.map(row => <span className={row[metric] === null ? "unmeasured" : ""} key={row.day}
        title={row.day + " · " + rate(row[metric]) + " · " + row.answers + " answers"} style={{ height: 100 * (row[metric] ?? 0) + "%" }} />)}
    </div>
    <div className="axis"><span>{trend[0]?.day}</span><span>0–100% · Days with answers only</span><span>{trend.at(-1)?.day}</span></div>
    <details><summary>Daily data</summary><DataTable rows={trend.map(r => ({ day: r.day, answers: r.answers, reviewed: r.reviewed,
      citation_rate: r.citation_rate, mention_rate: r.mention_rate, recommendation_rate: r.recommendation_rate, first_rate: r.first_rate }))} /></details>
  </figure>;
}

function Compare({ filters, days }: { filters: Filters; days: number }) {
  const window = days || 28;
  const { data, error, reload } = useData<Comparison>("compare_visibility", { ...filters, since: undefined, days: window });
  return <section className="card">
    <h2>Matched comparison</h2>
    <small>Last {window} days against the previous {window} days · Only the same question, model, engine and collection method are compared.</small>
    {!!data?.recheck && <p>{quantity(data.recheck,"answer")} excluded pending brand review.</p>}
    {!data ? <Progress error={error} retry={reload} /> : !data.matched ?
      <p>Repeat a question across both windows to measure change.</p> : <>
        <p>{quantity(data.matched, "matched group")} · {data.matched_reviewed} reviewed in both periods · {data.matched_tagged} tagged in both · {data.excluded} unmatched</p>
        <DataTable rows={[{ period: "Earlier", ...data.previous }, { period: "Recent", ...data.current }]} />
        {data.limited && <small>At least one period exceeded 500 answers. Narrow the filters for a complete comparison.</small>}
      </>}
  </section>;
}

function BrandView({ data, url }: { data: Analysis; url: string }) {
  return <section className="card">
    <div className="card-head"><h2>Brand comparisons</h2><Link href={lab(url, "influence")}>Explore influence →</Link></div>
    <div className="data-table" tabIndex={0}><table>
      <thead><tr><th>Brand</th><th>Mentioned</th><th>Recommended</th><th>First choice</th><th>Share</th><th>Positive</th></tr></thead>
      <tbody>{data.brands.map(b => <tr key={b.brand}><th scope="row">{b.brand}</th><td>{rate(b.mention_rate)}</td>
        <td>{rate(b.recommendation_rate)}</td><td>{rate(b.first_rate)}</td><td>{rate(b.share)}</td><td>{rate(b.positive_rate)}</td></tr>)}</tbody>
    </table></div>
    <small>Share counts all tracked recommendations. Positive sentiment uses only tagged answers for that brand.</small>
    {data.brands.filter(b => b.tagged).map(b => <div className="lab-item" key={b.brand}>
      <strong>{b.brand}</strong><small>{b.sentiment.map(s => s.label + " · " + s.count).join(" / ")}</small>
      <div className="property-tags">{b.attributes.map(a => <span key={a.label}>{a.label} · {a.count}</span>)}</div>
    </div>)}
  </section>;
}

function QuestionView({ data, url }: { data: Analysis; url: string }) {
  const [limit, more] = useState(6);
  return <section className="card"><h2>Performance by question</h2>
    {data.prompts.slice(0, limit).map(p => <div className="lab-item" key={p.id}>
      <Link href={lab(url, "answers") + "?prompt=" + p.id}>{p.question}</Link>
      <small>{[p.market, p.topic, "Intent " + p.intent + "/5"].filter(Boolean).join(" · ")}</small>
      <div className="property-tags"><span>{p.citations}/{p.answers} cited</span><span>{p.mentions}/{p.answers} mentioned</span>
        <span>{p.reviewed ? p.recommendations + "/" + p.reviewed + " recommended" : "No reviews"}</span>
        {p.alternatives.map(a => <span key={a.label}>{a.label} · {a.count}</span>)}</div>
    </div>)}
    {limit < data.prompts.length && <button className="ghost btn-small" onClick={() => more(limit + 10)}>Show more questions</button>}
    {data.prompts.length < data.summary.prompts && <small>Showing up to 100 questions by purchase intent.</small>}
    <details><summary>Engine searches and follow-ups</summary>
      <h3>Searches</h3><DataTable rows={data.searches} /><h3>Follow-up questions</h3><DataTable rows={data.followups} /></details>
  </section>;
}

function NextSteps({ data, url }: { data: Dashboard; url: string }) {
  const { run, status, busy } = useAction();
  return <section className="card">
    <div className="card-head"><h2>What to investigate</h2><Link href={rootPath(url, "opportunities")}>Opportunities →</Link></div>
    {data.opportunities.slice(0, 4).map((item, i) => <FindingView item={item} key={i} />)}
    {!!data.fact_issues.length && <details><summary>Flagged claims ({data.summary.discrepancies})</summary>
      {data.fact_issues.map((issue, i) => <article key={i} className="lab-item"><strong>{issue.fact}</strong>
        <p>“{issue.claim}”</p><Link href={evidence(url, issue.id)}>{issue.engine} · Review evidence</Link></article>)}</details>}
    <p className="muted">Save the latest 500 observations across all filters to refresh today’s site report and opportunities.</p>
    <button disabled={busy} onClick={() => run(async () => {
      const saved = await workspace<{ results: RefreshResult[] }>("refresh", { site_url: url, sources: ["visibility"] });
      const result = saved.results[0];
      if (!result?.report) throw new Error(result?.error ?? "Could not save the snapshot.");
      return "Today’s AI visibility report is saved.";
    })}>Save visibility snapshot</button>{status}
  </section>;
}

export function Summary({ site }: { site: Context }) {
  const { values, controls, days } = useFilters(site.site_url);
  const { data, error, reload } = useData<Dashboard>("visibility_report", { ...values, section: "dashboard" });
  return <>
    {controls}
    {!!data?.recheck && <section className="card">
      <h2>Brand list changed</h2>
      <p>{quantity(data.recheck,"answer")} excluded from this selection until reviewed against the current brands and aliases.</p>
      <Link href={lab(site.site_url,"answers")+"?unreviewed=1"}>Review pending answers →</Link>
    </section>}
    {!data ? <Progress error={error} retry={reload} /> : data.recheck && !data.summary.answers ? null : !data.summary.answers ?
      (days || Object.values(values).filter(Boolean).length > 1 ? <p className="card">No answers match this selection.</p> : <Start site={site} />) : <>
        <Scoreboard data={data} site_url={site.site_url} />
        <BrandView data={data} url={site.site_url} />
        <NextSteps data={data} url={site.site_url} />
        <Timeline trend={data.trend} />
        <Compare filters={values} days={days} />
        <section className="card"><h2>Engine breakdown</h2>
          <DataTable rows={data.engines.map(e => ({ engine: e.engine, answers: e.answers, reviewed: e.reviewed,
            citation_rate: e.citation_rate, mention_rate: e.mention_rate, recommendation_rate: e.recommendation_rate, first_rate: e.first_rate }))} />
        </section>
        <QuestionView data={data} url={site.site_url} />
        <small>{data.methodology} API responses can differ from consumer apps.</small>
      </>}
  </>;
}
