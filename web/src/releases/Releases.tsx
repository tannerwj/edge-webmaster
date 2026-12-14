import { useState } from "react";
import type { Release, ReleaseView } from "../../../src/releases/model";
import type { SiteChange } from "../../../src/sites/model";
import type { RefreshResult } from "../../../src/signals/model";
import { CopyButton } from "../components/CopyButton";
import { Link, navigate } from "../components/nav";
import { field, rootPath, useData, workspace } from "../sites/client";
import { Pages, Progress, quantity, useAction, when } from "../sites/shared";
import { Badge, Detail, Result } from "./Result";

interface Listing { checks: Release[]; next: number | null }
const sample = JSON.stringify([{ url: "/pricing", status: 200, noindex: false, robots_allowed: true, in_sitemap: true,
  has_title: true, canonical: "/pricing", schema_errors: 0 }],null,2);

function Intake({ site }: { site: string }) {
  const query = new URLSearchParams(location.search);
  const [baseline, setBaseline] = useState(query.get("baseline") ?? "");
  const [change, setChange] = useState(query.get("change") ?? "");
  const [key] = useState(() => "release-" + crypto.randomUUID());
  const [stage, choose] = useState(change ? "live" : "preview");
  const [result, update] = useState<ReleaseView>();
  const history = useData<Listing>("list_releases", { site_url: site, limit: 50 });
  const log = useData<{ changes: SiteChange[] }>("list_changes", { site_url: site, limit: 100 });
  const save = useAction();
  const submit = save.submit(async fields => {
    let pages: unknown;
    try { pages = JSON.parse(field(fields, "pages")); }
    catch { throw new Error("Paste a valid JSON array of page observations."); }
    const at = field(fields, "time");
    const args = { site_url: site, prefix: field(fields, "prefix"), label: field(fields, "label"),
      observed_at: at ? Math.floor(new Date(at).getTime()/1000) : undefined, baseline_id: field(fields, "baseline"),
      change_id: field(fields, "change"), stage, complete: fields.get("complete") === "on", pages };
    const preview = await workspace<ReleaseView>("check_release", args);
    update(preview);
    setPrepared({ ...args, observed_at: preview.check.observed_at });
  });
  const [prepared, setPrepared] = useState<object>();
  const record = useAction();
  const store = () => record.run(async () => {
    if (!prepared) return;
    const saved = await workspace<ReleaseView>("record_release", { ...prepared, external_id: key });
    navigate(rootPath(site, "releases/" + saved.check.id));
    window.scrollTo(0,0);
  });
  const earlier = history.data?.checks ?? [];
  const changes = log.data?.changes ?? [];
  return <>
    <section className="card">
      <div className="card-head"><h2>Check a release</h2><Link href={rootPath(site,"releases")}>Cancel</Link></div>
      <p className="muted">Use public observations from your own build or crawler. Choose the public URLs the release would serve. Nothing gets deployed or fetched here.</p>
      <form onSubmit={submit} onChange={() => { update(undefined); setPrepared(undefined); }}>
        <fieldset className="release-fields" disabled={save.busy || record.busy}>
          <div className="site-fields">
            <label>Release label<input name="label" required maxLength={160} placeholder="Pricing launch · build 71" /></label>
            <label>Environment<select value={stage} onChange={e => choose(e.target.value)}>
              <option value="preview">Preview</option><option value="live">Live</option>
            </select></label>
            <label>Directory prefix<input name="prefix" required defaultValue="/" /></label>
            <label>Observed at · local time<input name="time" type="datetime-local" /></label>
            <label>Compare with<select name="baseline" value={baseline} onChange={e => setBaseline(e.target.value)}>
              <option value="">No baseline</option>
              {baseline && !earlier.some(c => c.id === baseline) && <option value={baseline}>Selected check</option>}
              {earlier.map(c => <option key={c.id} value={c.id}>{c.stage} · {c.label} · {when(c.observed_at)}</option>)}
            </select></label>
            {stage === "live" && <label>Recorded change<select name="change" value={change} onChange={e => setChange(e.target.value)}>
              <option value="">No linked change</option>
              {change && !changes.some(c => c.id === change) && <option value={change}>Selected change</option>}
              {changes.map(c => <option key={c.id} value={c.id}>{c.title} · {when(c.occurred_at)}</option>)}
            </select></label>}
          </div>
          {(log.error || history.error) && <p role="alert">{log.error ?? history.error}</p>}
          <small>Leave time empty for a fresh observation. Compare only matching URLs. Live checks become available in page evidence.</small>
          <label>Page observations · JSON array<textarea name="pages" rows={7} required maxLength={210000} placeholder={sample} spellCheck={false} /></label>
          <details><summary>How to format observations</summary>
            <p>Supply up to 200 URLs. Omit unknown fields. Use the first HTTP status and each redirect’s target in <code>redirect</code>. Use an empty string for a checked but absent canonical or redirect. Keep queries, fragments, raw HTML and private data out.</p>
            <CopyButton label="Copy example JSON" value={sample} />
          </details>
          <div className="source-list"><label><input type="checkbox" name="complete" />Complete export for this directory</label></div>
          <small>Complete checks flag omitted indexable inventory URLs. Leave unchecked for changed pages or samples.</small>
          <button disabled={save.busy || record.busy}>Run check</button>
        </fieldset>
        {save.status}
      </form>
    </section>
    {result && <><div className="card-head">
      <p>Review these results before saving to the website.</p>
      <button onClick={() => void store()} disabled={save.busy || record.busy}>Save release check</button>
    </div>{record.status}<Result data={result} /></>}
  </>;
}

function Archive({ site }: { site: string }) {
  const [stage, choose] = useState("");
  const [offset, set] = useState(0);
  const { data, error, reload } = useData<Listing>("list_releases", { site_url: site, stage, offset });
  const save = useAction();
  const report = () => save.run(async () => {
    const result = await workspace<{ results: RefreshResult[] }>("refresh", { site_url: site, sources: ["release"] });
    if (result.results[0]?.error) throw new Error(result.results[0].error);
    return "Latest live checks saved to Reports and Opportunities.";
  });
  return <section className="card">
    <div className="card-head"><h2>Release history</h2><Link className="btn-link" href={rootPath(site,"releases/new")}>Check a release</Link></div>
    <p className="muted">Compare a build with the page inventory. Retest live pages after deployment. Keep previews separate from live evidence.</p>
    <div className="row">
      <select className="compact-select" aria-label="Release environment" value={stage} onChange={e => { choose(e.target.value); set(0); }}>
        <option value="">All checks</option><option value="preview">Preview</option><option value="live">Live</option>
      </select>
      <button className="ghost btn-small" disabled={save.busy} onClick={() => void report()}>Save live report</button>
    </div>
    {save.status}
    {data ? <>
      {!data.checks.length && <p>No checks in this view yet. <Link href={rootPath(site, "pages")}>Review the page inventory →</Link></p>}
      {data.checks.map(c => <Link key={c.id} href={rootPath(site, "releases/" + c.id)} className="task-row">
        <div><strong>{c.label}</strong><small>{c.stage} · {when(c.observed_at)} · {quantity(c.pages,"page")} · {c.complete ? "complete" : "partial"}</small></div>
        <div><Badge outcome={c.outcome} /><small>{c.hold} on hold · {c.review} to review · {c.incomplete} incomplete</small></div>
      </Link>)}
      <Pages offset={offset} next={data.next} step={15} change={set} />
    </> : <Progress error={error} retry={reload} />}
  </section>;
}

export function Releases({ site, section }: { site: string; section?: string }) {
  if (!section) return <Archive site={site} />;
  return section === "new" ? <Intake site={site} /> : <Detail site={site} id={section} />;
}
