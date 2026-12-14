import { useState } from "react";
import { SOURCES, type Brief, type Opportunity } from "../../../src/signals/model";
import { TASK_VIEWS, type Task, type TaskList, type TaskSummary } from "../../../src/tasks/model";
import { Link, navigate } from "../components/nav";
import { field, rootPath, useData, workspace } from "../sites/client";
import { pretty } from "../sites/Numbers";
import { Pages, Progress, useAction, when } from "../sites/shared";
import { TaskDetail, TaskStatus } from "./TaskDetail";

function Form({ site, finding }: { site: string; finding?: Opportunity }) {
  const [key] = useState(() => "owner-" + crypto.randomUUID());
  const save = useAction();
  const seed = finding?.url ?? new URLSearchParams(location.search).get("url") ?? "";
  const valid = seed.startsWith(site) && seed.length <= 900 && !/[?#]/.test(seed);
  const submit = save.submit(async data => {
    const result = await workspace<{ task: Task }>("create_task", {
      site_url: site, external_id: key, title: field(data, "title"), request: field(data, "request"),
      acceptance: field(data, "acceptance"), priority: Number(field(data, "priority")),
      url: field(data, "url"), finding_id: finding?.id,
    });
    navigate(rootPath(site, "tasks/" + result.task.id));
    window.scrollTo(0, 0);
  });
  return <section className="card">
    <div className="card-head"><h2>New task</h2><Link href={rootPath(site, "tasks")}>Cancel</Link></div>
    <p className="muted">{finding ? "Only agents with access to this finding’s source can see this task." :
      "Visible to every agent on this website."} Tasks never authorize spending, publishing or provider changes.</p>
    {finding && <div className="task-context"><strong>{SOURCES[finding.source].name}</strong><p>{finding.evidence}</p></div>}
    <form onSubmit={submit}>
      <label>Task title<input name="title" required maxLength={180} defaultValue={finding?.title?.slice(0,180)} placeholder="Check the pricing page on mobile" /></label>
      <label>Requested work<textarea name="request" rows={3} required maxLength={1200} defaultValue={finding?.action?.slice(0,1200)}
        placeholder="Reproduce the problem and record the steps." /></label>
      <label>Acceptance criteria<textarea name="acceptance" rows={3} required maxLength={800}
        placeholder="Include viewport size, affected controls, observations and a way to verify the fix." /></label>
      <div className="site-fields">
        <label>Public page URL · optional<input name="url" type="url" maxLength={900} defaultValue={valid ? seed : ""} readOnly={!!finding && valid} placeholder={site} /></label>
        <label>Priority · 1 to 100<input name="priority" type="number" min={1} max={100} required defaultValue={finding?.priority || 50} /></label>
      </div>
      <small>Only one task per exact URL can be claimed at a time. Omit queries, fragments and private information.</small>
      <button disabled={save.busy}>Create task</button>
      {save.status}
    </form>
  </section>;
}

function Promote({ site, id }: { site: string; id: string }) {
  const { data, error, reload } = useData<Brief>("get_brief", { site_url: site, limit: 150 });
  if (!data) return <Progress error={error} retry={reload} />;
  const item = data.opportunities.find(i => i.id === id);
  if (!item) return <p>This finding is no longer in the active brief. <Link href={rootPath(site, "opportunities")}>Review current findings</Link></p>;
  if (item.task_id) return <p>This finding already has an <Link href={rootPath(site, "tasks/" + item.task_id)}>active task</Link>.</p>;
  return <Form site={site} finding={item} />;
}

function Row({ item }: { item: TaskSummary }) {
  const target = rootPath(item.site_url, "tasks/" + item.id);
  return <Link href={target} className="task-row">
    <div><strong>{item.title}</strong>
      <small>{item.url ? item.url.slice(item.site_url.length - 1) + " · " : ""}{item.source ? SOURCES[item.source].name : "Site"} · Priority {item.priority}</small>
    </div>
    <div><TaskStatus item={item} /><small>{item.state === "claimed" ? item.actor_name + " until " + when(item.lease_until) : "Updated " + when(item.updated_at)}</small></div>
  </Link>;
}

function List({ site }: { site: string }) {
  const [view, setView] = useState("active");
  const [offset, setOffset] = useState(0);
  const { data, error, reload } = useData<TaskList>("list_tasks", { site_url: site, offset, view, limit: 15 });
  function change(name: string) { setView(name); setOffset(0); }
  return <section className="card">
    <div className="card-head"><h2>Website tasks</h2><Link className="btn-link" href={rootPath(site, "tasks/new")}>New task</Link></div>
    <p className="muted">Agents claim work for a limited time. Review their evidence before closing a task.</p>
    {data && <div className="queue-options" role="group" aria-label="Filter website tasks">
      {(["active","ready","claimed","blocked","review"] as const).map(key =>
        <button className="ghost" key={key} aria-pressed={view === key} onClick={() => change(key)}>{pretty(key)} <strong>{data.totals[key]}</strong></button>)}
    </div>}
    <div className="row">
      <select aria-label="Task view" className="compact-select" value={view} onChange={e => change(e.target.value)}>
        {TASK_VIEWS.filter(k => k !== "mine").map(k => <option key={k} value={k}>{pretty(k)} tasks</option>)}
      </select>
      <button className="ghost btn-small" onClick={reload}>Refresh tasks</button>
    </div>
    {data ? <>
      {!data.tasks.length && <p className="muted">No tasks in this view. Start from a <Link href={rootPath(site, "opportunities")}>current finding</Link> or add your own task.</p>}
      {data.tasks.map(item => <Row key={item.id} item={item} />)}
      <Pages step={15} offset={offset} change={setOffset} next={data.next} />
    </> : <Progress error={error} retry={reload} />}
  </section>;
}

export function Tasks({ site, section }: { site: string; section?: string }) {
  const finding = new URLSearchParams(location.search).get("finding");
  if (section === "new") return finding ? <Promote site={site} id={finding} /> : <Form site={site} />;
  return section ? <TaskDetail site={site} id={section} /> : <List site={site} />;
}
