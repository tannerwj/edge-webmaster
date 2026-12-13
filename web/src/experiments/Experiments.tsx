import { useState } from "react";
import { DECISIONS, type Experiment, type Windows } from "../../../src/experiments/model";
import type { SiteChange } from "../../../src/sites/model";
import { Link } from "../components/nav";
import { field, pagePath, rootPath, useData, workspace, type Context } from "../sites/client";
import { pretty } from "../sites/Numbers";
import { Pages, Progress, useAction, when } from "../sites/shared";
import { PlanBuilder, titles } from "./Plan";
import { magnitude, Results } from "./Results";

function Schedule({ periods, zone }: { periods: Windows; zone: string }) {
  return <>
    <div className="periods">
      <div><small>Before</small>{periods.before.start_date} – {periods.before.end_date}</div>
      <div><small>Launch · excluded</small>{periods.launch_day}</div>
      <div><small>After</small>{periods.after.start_date} – {periods.after.end_date}</div>
    </div>
    <p className="small muted">Measurement opens {periods.due_on} · {zone} · {periods.retrospective ? "Planned after launch" : "Planned before launch"}</p>
  </>;
}

type Props = { item: Experiment; reload: () => void };
function actionsFor(item: Experiment, reload: () => void) {
  return async (operation: string, extra = {}) => {
    await workspace(operation, { site_url: item.site_url, id: item.id, revision: item.revision, ...extra });
    reload();
  };
}

function Start({ item, reload, changes }: Props & { changes: SiteChange[] }) {
  const action = useAction();
  const eligible = changes.filter(c => !c.urls.includes(item.plan.control_url) &&
    (!item.plan.url || !c.urls.length || c.urls.includes(item.plan.url)));
  const submit = action.submit(data => actionsFor(item, reload)("start_experiment", { change_id: field(data, "change") }));
  return <>
    {eligible.length > 0 && <form onSubmit={submit}>
      <label>Recorded change<select name="change" defaultValue="" required><option disabled value="">Select a launch</option>
        {eligible.map(c => <option key={c.id} value={c.id}>{c.title} · {when(c.occurred_at)}</option>)}</select></label>
      <button disabled={action.busy}>Link change</button>{action.status}
    </form>}
    <p className="small"><Link href={rootPath(item.site_url, "changes")}>Record a change →</Link></p>
  </>;
}

function Decide({ item, reload }: Props) {
  const action = useAction();
  const submit = action.submit(data => actionsFor(item, reload)("close_experiment", Object.fromEntries(data)));
  return <details>
    <summary>{item.latest ? "Record a decision" : "Stop this experiment"}</summary>
    <p className="small muted">Closing a test locks the result and note. Your website stays as it is.</p>
    <form onSubmit={submit}>
      <label>Decision<select name="decision" required defaultValue="">
        <option disabled value="">Choose an outcome</option>
        {DECISIONS.filter(d => item.latest || d === "stop").map(d => <option key={d} value={d}>{pretty(d)}</option>)}
      </select></label>
      <label>Rationale<textarea name="note" maxLength={1500} required rows={2} /></label>
      <button disabled={action.busy}>Close experiment</button>{action.status}
    </form>
  </details>;
}

function Measure({ item, reload }: Props) {
  const action = useAction();
  return <div className="row">
    <button disabled={action.busy} onClick={() => void action.run(() => actionsFor(item, reload)("measure_experiment"))}>
      {action.busy ? "Measuring…" : item.latest ? "Measure again" : "Measure result"}</button>
    <small>{item.plan.source === "visibility" ? "Uses saved answers." : "Uses provider read quota."}</small>
    {action.status}
  </div>;
}

function TestCard({ item, reload, changes }: Props & { changes: SiteChange[] }) {
  const { plan, windows, state } = item;
  const sign = plan.direction === "increase" ? 1 : -1;
  return <section className="card experiment">
    <div className="card-head"><h2>{plan.title}</h2><span className={"pill " + (state === "due" ? "pill-warn" : "pill-off")}>{pretty(state)}</span></div>
    <p>{plan.hypothesis}</p>
    <div className="property-tags">
      <span>{titles[plan.source]}</span><span>{pretty(plan.metric)} · target {magnitude(plan.metric, sign * plan.minimum_change)}</span>
      <span>{plan.days} days per period</span>{plan.brand && <span>{plan.brand}</span>}
      {Object.entries(plan.filters).map(([key, value]) => <span key={key}>{pretty(key)} · {value}</span>)}
    </div>
    {plan.url && <p className="small">Test · <Link href={pagePath(item.site_url, plan.url)}>{plan.url}</Link></p>}
    {plan.control_url && <p className="small">Comparison · <Link href={pagePath(item.site_url, plan.control_url)}>{plan.control_url}</Link></p>}
    {state === "planned" && <Start item={item} reload={reload} changes={changes} />}
    {item.change_title && <p><strong>Change</strong> · {item.change_title}</p>}
    {windows && <Schedule periods={windows} zone={plan.time_zone} />}
    {item.latest && <Results item={item} result={item.latest} />}
    {(state === "due" || state === "measured") && <Measure item={item} reload={reload} />}
    {item.decision ? <p><strong>{pretty(item.decision)}</strong> · {item.note}</p> : <Decide item={item} reload={reload} />}
  </section>;
}

export function Experiments({ site }: { site: Context }) {
  const [closed, include] = useState(false);
  const [offset, advance] = useState(0);
  const step = 10;
  const { site_url } = site;
  const { data, error, reload } = useData<{ experiments: Experiment[]; next: number | null }>("list_experiments",
    { site_url, include_closed: closed, limit: step, offset });
  const changes = useData<{ changes: SiteChange[] }>("list_changes", { site_url, limit: 100 });
  const saved = () => { advance(0); reload(); };
  const url = new URLSearchParams(location.search).has("url");
  return <>
    <div className="card-head">
      <h2>Experiments</h2>
      <label className="inline-check"><input type="checkbox" checked={closed} onChange={e => { include(e.target.checked); advance(0); }} /> Include closed</label>
    </div>
    {changes.error && <Progress error={changes.error} retry={changes.reload} />}
    {!data ? <Progress error={error} retry={reload} /> : <>
      <PlanBuilder site={site} first={url || (!offset && !data.experiments.length)} saved={saved} />
      {data.experiments.map(item => <TestCard key={item.id} item={item} reload={saved} changes={changes.data?.changes ?? site.changes} />)}
      <Pages change={advance} offset={offset} next={data.next} step={step} />
    </>}
  </>;
}
