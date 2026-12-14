import { SourcePlanner } from "./SourcePlan";
import { useRef, useState } from "react";
import type { Analysis } from "../../../src/visibility/metrics";
import { TYPES, type Neighbor, type Node } from "../../../src/visibility/model";
import { Link } from "../components/nav";
import { field, useData, workspace, type Context } from "../sites/client";
import { External } from "../sites/FindingView";
import { count, rate } from "../sites/Numbers";
import { Pages, Progress, quantity, useAction } from "../sites/shared";
import { evidence } from "./shared";
import { useFilters, type Filters } from "./Filters";

type Graph = { focus: Node; count: number; neighbors: Neighbor[]; other_nodes: number; examples: string[]; limited: boolean; recheck: number };
type Source = Analysis["urls"][number];
type Sources = { items: Source[]; total: number; limited: boolean; recheck: number };
type Focus = (n: Node) => void;
const kinds = { brand: "Brand", prompt: "Question", publisher: "Publisher", engine: "Engine", attribute: "Attribute" };

function Branches({ rows, max, reverse }: { rows: Neighbor[]; max: number; reverse?: boolean }) {
  return <svg className="branches" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
    {rows.map((r, i) => {
      const y = 100 * (i + .5) / rows.length;
      return <path key={i} d={reverse ? `M0,50 C45,50 55,${y} 100,${y}` : `M0,${y} C45,${y} 55,50 100,50`}
        strokeWidth={1 + 5 * r.count / max} vectorEffect="non-scaling-stroke" />;
    })}
  </svg>;
}

function Cluster({ rows, focus }: { rows: Neighbor[]; focus: Focus }) {
  return <div className="cluster">{rows.map(item =>
    <button key={item.type + item.name} className="node" onClick={() => focus(item)} title={item.name}>
      <span>{kinds[item.type]} · {item.count}</span><strong>{item.name}</strong>
    </button>)}</div>;
}

function MapView({ graph, focus, url }: { graph: Graph; focus: Focus; url: string }) {
  const sorted = [...graph.neighbors].sort((a, b) => b.count - a.count);
  const featured = new Set(sorted.filter((item, i) => i === sorted.findIndex(n => n.type === item.type)));
  for (const item of sorted) { if (featured.size >= 8) break; featured.add(item); }
  const shown = [...featured];
  const left = shown.filter((_, i) => i % 2 === 0);
  const right = shown.filter((_, i) => i % 2 === 1);
  return <>
    <div className="network" aria-label="Related evidence">
      <Cluster rows={left} focus={focus} />
      <Branches rows={left} max={graph.count} />
      <div className="hub"><span>{kinds[graph.focus.type]}</span><strong>{graph.focus.name}</strong>
        <span>{quantity(graph.count, "answer")}</span></div>
      <Branches rows={right} max={graph.count} reverse />
      <Cluster rows={right} focus={focus} />
    </div>
    <div className="row small">Examples for this selection
      {graph.examples.map((id, i) => <Link key={id} href={evidence(url, id)}>Answer {i + 1}</Link>)}</div>
    <details><summary>Inspect connections and recommendations ({graph.neighbors.length})</summary>
      <div className="data-table"><table><thead><tr><th>Connection</th><th>Answers</th><th>Brand recommended</th><th>Examples</th></tr></thead>
        <tbody>{graph.neighbors.map(n => <tr key={n.type + n.name}>
          <td><small>{kinds[n.type]}</small><button className="text-action" onClick={() => focus(n)}>{n.name}</button></td>
          <td>{n.count}</td><td>{n.reviewed ? n.recommendations + " / " + n.reviewed + " reviewed" : "—"}</td>
          <td>{n.examples.map((id, i) => <Link key={id} href={evidence(url, id)}>#{i + 1} </Link>)}</td>
        </tr>)}</tbody></table></div>
      {!!graph.other_nodes && <small>{graph.other_nodes} less frequent connections omitted.</small>}
    </details>
  </>;
}

function MapPanel({ site, filters, path, focus, back }: {
  site: Context; filters: Filters; path: Node[]; focus: Focus; back: () => void;
}) {
  const current = path.at(-1)!;
  const { data, error, reload } = useData<Graph>("influence_graph", { ...filters, type: current.type, name: current.name, limit: 10 });
  return <section className="card">
    <div className="card-head"><h2>Influence map</h2>
      <div className="row">{path.length > 1 && <button className="ghost btn-small" onClick={back}>← Back</button>}
        <select className="compact-select" aria-label="Explore a brand" value={current.type === "brand" ? current.name : ""}
          onChange={e => focus({ type: "brand", name: e.target.value })}>
          <option disabled value="">Explore a brand</option>
          {[...new Set([site.name, ...site.profile.competitors])].map(brand => <option key={brand}>{brand}</option>)}
        </select>
      </div>
    </div>
    <p className="muted small">Select a connection to explore it. Thicker lines mean more shared answers. A shared citation alone cannot establish why a brand was recommended.</p>
    {!data ? <Progress error={error} retry={reload} /> : data.count ?
      <MapView graph={data} focus={focus} url={site.site_url} /> :
      <p>No matching answers for “{current.name}”. Try a competitor or choose a publisher below.</p>}
    {!!data?.recheck && <p>{data.recheck} excluded pending brand review.</p>}
    {data?.limited && <small>Based on the latest 500 matching observations.</small>}
  </section>;
}

function Publisher({ item, site_url, focus, reload }: { item: Source; site_url: string; focus: Focus; reload: () => void }) {
  const { busy, status, submit } = useAction();
  return <article className="lab-item">
    <div className="card-head"><div className="row">
      <strong>{item.domain}</strong>{item.own && <span className="pill pill-ok">Own site</span>}
      <button className="text-action" onClick={() => focus({ type: "publisher", name: item.domain })}>Map publisher</button>
    </div><span className="pill pill-info">Priority {item.score}/100</span></div>
    <p className="small"><External url={item.url} /></p>
    <small>{quantity(item.citations, "answer")} ({rate(item.frequency)}) · {quantity(item.reach, "question")} ({rate(item.coverage)}) · Mean intent {count(item.mean_intent)}/5</small>
    <small>Effort {item.effort}/5{item.cost != null && " · Estimated cost " + count(item.cost)}
      {item.score_per_cost != null && " · Priority per cost unit " + Number(item.score_per_cost.toPrecision(3))}</small>
    <div className="row small">
      <Link href={evidence(site_url, item.example_id)}>See an answer</Link>
      {item.co_recommendations.map(b => <span className="pill pill-off" key={b.label}>{b.label} · {b.count}</span>)}
    </div>
    {item.note && <p>{item.note}</p>}
    <details><summary>Estimate effort and cost</summary>
      <form onSubmit={submit(async form => {
        const cost = field(form, "cost");
        await workspace("score_source", { site_url, url: item.url, effort: Number(field(form, "effort")),
          cost: cost ? Number(cost) : undefined, note: field(form, "note") });
        reload();
      })}>
        <div className="site-fields">
          <label>Effort from 1 (low) to 5 (high)<input name="effort" defaultValue={item.effort} required type="number" min={1} max={5} /></label>
          <label>Estimated cost in your currency<input name="cost" type="number" min={0} step="0.01" defaultValue={item.cost ?? ""} /></label>
        </div>
        <label>Editorial note<input name="note" maxLength={500} defaultValue={item.note} /></label>
        <button disabled={busy}>Save estimate</button>{status}
      </form>
    </details>
  </article>;
}

function SourceList({ filters, focus, changed }: { filters: Filters; focus: Focus; changed:()=>void }) {
  const [offset, change] = useState(0);
  const [sort, order] = useState("score");
  const { data, error, reload } = useData<Sources>("visibility_report", { ...filters, section: "urls", sort, offset, limit: 8 });
  return <section className="card">
    <div className="card-head"><h2>Cited pages{data && " · " + data.total}</h2>
      <select value={sort} aria-label="Source order" className="compact-select" onChange={e => { order(e.target.value); change(0); }}>
        <option value="score">Priority</option><option value="cost">Priority per cost unit</option>
        <option value="citations">Citation count</option>
      </select></div>
    <small>Priority combines citation frequency (45%), question coverage (35%) and purchase intent (20%), divided by estimated effort. Use the same currency for cost estimates.</small>
    {!data ? <Progress error={error} retry={reload} /> : <>
      {!data.items.length && <p>No citations found for this selection.</p>}
      {data.items.map(item => <Publisher key={item.url} item={item} site_url={filters.site_url} focus={focus} reload={()=>{reload();changed();}} />)}
      <Pages offset={offset} change={change} step={8} next={offset + 8 < data.total ? offset + 8 : null} />
    </>}
  </section>;
}

export function Influence({ site }: { site: Context }) {
  const { controls, values } = useFilters(site.site_url);
  const [revision,saved] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const [path, setPath] = useState<Node[]>([{ type: TYPES[0], name: site.name }]);
  const focus: Focus = ({ type, name }) => {
    setPath([...path, { type, name }]);
    ref.current?.scrollIntoView({ block: "start" });
  };
  return <div ref={ref}>{controls}
    <MapPanel site={site} filters={values} path={path} focus={focus} back={() => setPath(path.slice(0, -1))} />
    <SourcePlanner key={JSON.stringify(values)+revision} filters={values} />
    <SourceList key={JSON.stringify(values)} filters={values} focus={focus} changed={()=>saved(v=>v+1)} />
  </div>;
}
