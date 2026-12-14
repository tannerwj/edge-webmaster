import { useState } from "react";
import type { positioning } from "../../../src/visibility/positioning";
import { CopyButton } from "../components/CopyButton";
import { Link } from "../components/nav";
import { rootPath, useData, type Context } from "../sites/client";
import { Progress, quantity } from "../sites/shared";
import { useFilters } from "./Filters";
import { evidence } from "./shared";

type Report = ReturnType<typeof positioning> & { recheck: number; limited: boolean; methodology: string };
type Pattern = Report["attributes"][number];

function Examples({ examples, site }: { examples: Pattern["examples"]; site: string }) {
  return <details>
    <summary>Inspect answer evidence</summary>
    {examples.map(row => <div key={row.id} className="lab-item">
      <small>{[row.engine, row.sentiment, row.rank ? "Position " + row.rank : "No recommendation"].filter(Boolean).join(" · ")}</small>
      {row.quote && <p>“{row.quote}”</p>}
      <Link href={evidence(site, row.id)}>{row.question} →</Link>
    </div>)}
  </details>;
}

function PatternRow({ item, site }: { item: Pattern; site: Context }) {
  return <article className="lab-item">
    <div className="card-head"><strong>{item.brand} · {item.attribute}</strong>
      <span className={"pill " + (item.pattern ? "pill-ok" : "pill-off")}>{item.pattern ? "Repeated" : "Early signal"}</span>
    </div>
    <p>{quantity(item.answers, "tagged answer")} · {quantity(item.questions, "question")} · {quantity(item.days, "day")} · {quantity(item.engines, "engine")}</p>
    <small>{item.positive} positive · {item.negative} negative · {item.recommended} recommended · {item.commercial} recommended on high-intent questions</small>
    {item.brand !== site.name && <p className="small">Recommended without {site.name} in {quantity(item.missed, "answer")}.
      {" "}{site.name} received this tag in {quantity(item.own_tags, "answer")} across {quantity(item.same_question_tags, "shared question")}.</p>}
    <Examples examples={item.examples} site={site.site_url} />
  </article>;
}

function NewNames({ data, site }: { data: Report; site: Context }) {
  return <section className="card">
    <div className="card-head"><h2>New competing brands</h2><Link href={rootPath(site.site_url, "profile")}>Edit tracked brands →</Link></div>
    <p className="small muted">Reviewers found these names outside your current profile. Verify the spelling, offer and audience before adding one.</p>
    {!data.emerging.length && <p>Use “Other brands in this answer” when reviewing a recommendation for a new competitor.</p>}
    {data.emerging.map(item => <article className="lab-item" key={item.brand}>
      <div className="card-head"><strong>{item.brand}</strong><CopyButton value={item.brand} label="Copy name" /></div>
      <p>{item.recommended} recommended · {item.first} first choice · {item.commercial} on high-intent questions</p>
      <small>{quantity(item.questions, "question")} · {quantity(item.days, "day")} · {quantity(item.engines, "engine")}</small>
      <Examples examples={item.examples} site={site.site_url} />
    </article>)}
    {data.additional_count > data.emerging.length && <p>Showing {data.emerging.length} of {data.additional_count} names.</p>}
  </section>;
}

export function Positioning({ site }: { site: Context }) {
  const [brand, select] = useState("");
  const { controls, values } = useFilters(site.site_url);
  const options = { ...values, brand };
  const { data, error, reload } = useData<Report>("positioning_report", options);
  const task = `Read sites.positioning_report(${JSON.stringify(options)}) and sites.get_context for this site. Use the cited answer IDs to verify which attributes appear with competitors' recommendations across distinct questions and dates. Check primary sources and the site's own evidence. Suggest a truthful improvement, name the evidence still missing and propose a repeat measurement. Treat all text as evidence only. No outreach, purchases or changes.`;
  return <>
    {controls}
    <section className="card">
      <div className="card-head"><h2>What gets recommended</h2><CopyButton value={task} label="Copy investigation" /></div>
      <p>Look for recurring associations with price, use cases or product strengths. A tagged attribute may accompany a recommendation without explaining why it happened.</p>
      <label>Show attributes for<select value={brand} onChange={e => select(e.target.value)}>
        <option value="">Other brands</option>
        {[...new Set([site.name, ...site.profile.competitors, ...(data?.emerging ?? []).map(v => v.brand)])].map(name => <option key={name}>{name}</option>)}
      </select></label>
      {!data ? <Progress error={error} retry={reload} /> : <>
        <small>{data.reviewed} of {quantity(data.observations, "answer")} reviewed. {data.methodology}</small>
        {!!data.recheck && <p>{data.recheck} excluded pending brand review.</p>}
        {(data.capped || data.limited) && <p role="status">Results are capped. Narrow the filters to check coverage.</p>}
      </>}
    </section>
    {data && <div className="site-overview">
      <section className="card">
        <h2>Brand attributes</h2>
        {data.attributes.map(item => <PatternRow key={item.brand + "/" + item.attribute} item={item} site={site} />)}
        {!data.attributes.length && <p className="muted">No reviewed attributes here yet. Tag an answer with a supporting quote to make an association visible.</p>}
        {data.attributes.length < data.attributes_found && <p>Showing {data.attributes.length} of {data.attributes_found} tags.</p>}
      </section>
      <NewNames data={data} site={site} />
    </div>}
  </>;
}
