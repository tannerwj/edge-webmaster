import { useState, type FormEvent } from "react";
import { fmtDate } from "../api";
import { Link } from "../components/nav";
import { field, reason, rootPath, useData, workspace } from "../sites/client";

interface Project {
  name: string;
  site_url: string;
  revision: number;
  config_id: string | null;
  project_id: string | null;
  cached_at: number | null;
  pages: number;
}

function ProjectForm({ site, changed }: { site: Project; changed: (msg: string) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { site_url, revision, config_id, project_id, cached_at, pages } = site;
  async function save(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (busy) return;
    const form = event?.currentTarget;
    const data = form && new FormData(form);
    const payload = { site_url, revision, config_id: config_id ?? "" };
    setBusy(true);
    setError("");
    try {
      if (data) await workspace("configure_clarity", { ...payload, project_id: field(data, "project"), token: field(data, "token") });
      else await workspace("disconnect_clarity", payload);
      form?.reset();
      changed(data ? "Project saved. Collect visitor friction to check the token." : "Project disconnected.");
    } catch (err) { setError(reason(err)); }
    finally { setBusy(false); }
  }
  return <>
    {project_id && <p><strong>{project_id}</strong> · {cached_at ? "Last export " + fmtDate(cached_at) : "Awaiting first export"}</p>}
    <p>{pages} indexable pages · <Link href={rootPath(site_url, "pages")}>Review inventory</Link>
      {project_id && <> · <Link href={rootPath(site_url, "reports?source=friction")}>Open visitor friction</Link></>}</p>
    <form key={site_url} onSubmit={e => void save(e)}>
      <label>Clarity project ID<input required name="project" defaultValue={project_id ?? ""} placeholder="From your project dashboard URL" maxLength={64} /></label>
      <label>Data export token<input required type="password" autoComplete="new-password" name="token" maxLength={8192} /></label>
      <p className="small muted">Only the encrypted token is saved for authentication. Agents with this website’s Clarity grant can read aggregate reports.</p>
      <button disabled={busy}>{project_id ? "Replace project token" : "Connect project"}</button>
    </form>
    {project_id && <details>
      <summary>Disconnect project</summary>
      <p>Removes this token and its current cache. Archived reports are hidden until this site is linked again. Revoke the token in Clarity to disable it there.</p>
      <button className="danger" disabled={busy} onClick={() => void save()}>Disconnect Clarity</button>
    </details>}
    {error && <p className="result-bad" role="alert">{error}</p>}
  </>;
}

export function ClaritySetup({ refresh }: { refresh: () => void }) {
  const [after, setAfter] = useState("");
  const [selected, select] = useState(new URLSearchParams(location.search).get("site") ?? "");
  const [notice, setNotice] = useState("");
  const { data, error, reload } = useData<{ sites: Project[]; next: string | null }>("list_clarity", { after });
  const site = data?.sites.find(s => s.site_url === selected);
  function changed(msg: string) {
    setNotice(msg);
    reload();
    refresh();
  }
  function move(cursor: string) {
    setAfter(cursor);
    setNotice("");
    select("");
  }
  return <>
    <p>In your Clarity project, open Settings → Data export and <a href="https://learn.microsoft.com/en-us/clarity/setup-and-installation/clarity-data-export-api" target="_blank" rel="noreferrer">generate a token</a> as a project admin. Use a separate token per website.</p>
    <p className="small muted">The first request each UTC day uses export quota. Only aggregates for matching public inventory URLs are saved. Query strings, fragments and recordings are excluded.</p>
    {!data ? <p role="status">{error ?? "Loading sites…"}</p> : <>
      {data.sites.length ? <label>Clarity website<select value={site?.site_url ?? ""} onChange={e => { select(e.target.value); setNotice(""); }}>
        <option value="">Choose a website</option>
        {data.sites.map(s => <option key={s.site_url} value={s.site_url}>{new URL(s.site_url).hostname} · {s.name}{s.config_id ? " · linked" : ""}</option>)}
      </select></label> : <Link href="/sites/new">Save a website first</Link>}
      {after && <button className="ghost" onClick={() => move("")}>First sites</button>}
      {data.next && <button className="ghost" onClick={() => move(data.next!)}>More sites</button>}
      {notice && <p className="result-ok" role="status">{notice}</p>}
      {site && <ProjectForm key={site.site_url + site.revision} site={site} changed={changed} />}
    </>}
  </>;
}
