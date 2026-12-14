import { useState, type FormEvent } from "react";
import { Link } from "../components/nav";
import { CopyButton } from "../components/CopyButton";
import { SOURCES, REVIEW_STATES, type Brief, type Opportunity } from "../../../src/signals/model";
import { field, pagePath, reason, rootPath, useData, workspace } from "./client";
import { pretty } from "./Numbers";
import { FindingView } from "./FindingView";

function Review({ item, site_url, saved }: { item: Opportunity; site_url: string; saved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [edit, setEdit] = useState(false);
  const task = `Use Edge Webmaster to investigate opportunity ${item.id} for ${site_url}. Use sites.get_opportunity with this site_url and id to get its current evidence. Check the site profile, recent changes and relevant providers. Explain the best next step and its success measure. Do not publish or modify anything.`;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const data = new FormData(event.currentTarget);
    try {
      await workspace("review_opportunity", {
        site_url, id: item.id, revision: item.revision, note: field(data, "note"), status: field(data, "status"),
      });
      saved();
    } catch (err) { setError(reason(err)); }
    finally { setBusy(false); }
  }
  return <FindingView item={item}>
    {item.note && <p><strong>Review note</strong> · {item.note}</p>}
    <div className="row">
      <span className="provider-label">{SOURCES[item.source].name} · {pretty(item.status)}</span>
      <button className="ghost btn-small" onClick={() => setEdit(!edit)}>{edit ? "Cancel" : "Review"}</button>
      {item.task_id ? <Link href={rootPath(site_url, "tasks/" + item.task_id)}>View task</Link> :
        item.status !== "dismissed" && item.status !== "done" && <Link href={rootPath(site_url, "tasks/new?finding=" + item.id)}>Create task</Link>}
      {item.url?.startsWith(site_url) && <Link href={pagePath(site_url, item.url)}>See URL evidence</Link>}
      {item.source === "evidence" && <Link href={rootPath(site_url, "visibility/evidence")}>Check source evidence</Link>}
      {item.source === "visibility" && <Link href={rootPath(site_url, "visibility")}>Review AI evidence</Link>}
      <CopyButton label="Copy investigation" value={task} />
    </div>
    {edit && <form onSubmit={e => void submit(e)}>
      <label>Status<select name="status" defaultValue={item.status}>
        {REVIEW_STATES.map(status => <option key={status} value={status}>{pretty(status)}</option>)}
      </select></label>
      <label>Review note<textarea defaultValue={item.note} name="note" rows={2} maxLength={500} /></label>
      <button disabled={busy}>{busy ? "Saving…" : "Save review"}</button>
      {error && <p className="result-bad" role="alert">{error}</p>}
    </form>}
  </FindingView>;
}

function Focused({site_url,id}:{site_url:string;id:string}) {
  const {data,error,reload}=useData<{item:Opportunity}>("get_opportunity",{site_url,id});
  return <section className="card">
    <div className="card-head"><h2>Selected opportunity</h2>
      <Link href={rootPath(site_url,"opportunities")}>All opportunities →</Link></div>
    {data ? <Review item={data.item} site_url={site_url} saved={reload}/> :
      <p role="status">{error ?? "Loading opportunity…"}</p>}
  </section>;
}

export function Opportunities({site_url}:{site_url:string}) {
  const id=new URLSearchParams(location.search).get("finding");
  return id ? <Focused site_url={site_url} id={id}/> : <Current site_url={site_url}/>;
}

function Current({ site_url }: { site_url: string }) {
  const { data, error, reload } = useData<Brief>("get_brief", { site_url, limit: 150, include_reviewed: true });
  const [filter, setFilter] = useState("active");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(10);
  if (!data) return <p role="status">{error ?? "Loading opportunities…"}</p>;
  const active = data.opportunities.filter(i=>i.status!=="done" && i.status!=="dismissed").length;
  const matches = data.opportunities.filter(i => {
    const selected = filter === "active" ? i.status !== "done" && i.status !== "dismissed" : filter === "all" || i.status === filter;
    const text = [i.url, i.title, i.query, i.evidence, i.note, SOURCES[i.source].name].join(" ").toLowerCase();
    return selected && text.includes(search.toLowerCase().trim());
  });
  return <section className="card">
    <div className="card-head"><h2>{active} active opportunities</h2>
      <Link href={rootPath(site_url, "reports")}>Refresh reports →</Link></div>
    <p className="muted">Findings come from your latest saved reports. Priority reflects the scale of observed evidence. Verify intent and impact before acting.</p>
    <div className="site-fields">
      <label>Show<select value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="active">Active</option><option value="all">All statuses</option>
        {REVIEW_STATES.map(status => <option key={status} value={status}>{pretty(status)}</option>)}
      </select></label>
      <label>Search findings<input type="search" placeholder="Query, URL or source" value={search} onChange={e => setSearch(e.target.value)} /></label>
    </div>
    {matches.slice(0, limit).map(item => <Review key={item.id} item={item} site_url={site_url} saved={reload} />)}
    {matches.length > limit && <button className="ghost" onClick={() => setLimit(limit + 10)}>Show more ({matches.length - limit} remaining)</button>}
    {!matches.length && <p className="muted">{data.reports.length ? "No current findings match these filters." : "Collect your first report to begin."}</p>}
  </section>;
}
