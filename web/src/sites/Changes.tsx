import { useState, type FormEvent } from "react";
import { fmtDate } from "../api";
import { CHANGE_KINDS, type SiteChange } from "../../../src/sites/model";
import { Link } from "../components/nav";
import { field, lines, reason, rootPath, useData, workspace } from "./client";

export function History({ changes }: { changes: SiteChange[] }) {
  if (!changes.length) return <p className="muted">Deployments, edits and notes will appear here.</p>;
  return <ol className="site-history">{changes.map(item =>
    <li key={item.id}><span className="provider-label">{item.kind} · {fmtDate(item.occurred_at)}</span>
      <strong>{item.title}</strong>
      {item.notes && <p>{item.notes}</p>}
      {item.urls.length > 0 && <details><summary>{item.urls.length} changed URLs</summary>
        {item.urls.map(url => <a key={url} href={url} rel="noreferrer" target="_blank">{url}</a>)}</details>}
      {item.urls.length > 0 && <Link href={rootPath(item.site_url, "actions/new") + "?change=" + item.id}>Prepare submission →</Link>}
      <Link href={rootPath(item.site_url, "releases/new?change=" + item.id)}>Check live release →</Link>
      {item.external_id && <code>{item.external_id}</code>}
    </li>)}</ol>;
}

function SingleChange({ site_url, id }: { site_url: string; id: string }) {
  const { data, error } = useData<SiteChange>("get_change", { site_url, id });
  return <section className="card">
    <Link href={rootPath(site_url, "changes")}>← All changes</Link>
    {data ? <History changes={[data]} /> : <p role="status">{error ?? "Loading change…"}</p>}
  </section>;
}

export function Changes({ site_url }: { site_url: string }) {
  const id = new URLSearchParams(location.search).get("id");
  return id ? <SingleChange site_url={site_url} id={id} /> : <RecentChanges site_url={site_url} />;
}

function RecentChanges({ site_url }: { site_url: string }) {
  const { data, error, reload } = useData<{ changes: SiteChange[] }>("list_changes", { site_url, limit: 100 });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setMessage("");
    try {
      await workspace("record_change", {
        site_url, kind: fields.get("kind"), title: fields.get("title"), notes: fields.get("notes"),
        urls: lines(field(fields, "urls")),
      });
      form.reset();
      reload();
    } catch (err) { setMessage(reason(err)); }
    finally { setBusy(false); }
  }
  return <>
    <form className="card" onSubmit={e => void submit(e)}>
      <h2>Record a change</h2>
      <p className="muted">Mark a change that already happened. Agents can use <code>sites.record_change</code> with a release ID to avoid duplicates.</p>
      <div className="site-fields">
        <label>Type<select name="kind">{CHANGE_KINDS.map(kind => <option key={kind}>{kind}</option>)}</select></label>
        <label>Change title<input required name="title" maxLength={200} placeholder="Updated the pricing page" /></label>
        <label>Changed URLs · one per line<textarea name="urls" rows={3} placeholder={site_url} /></label>
        <label>Notes<textarea name="notes" rows={3} maxLength={2000} /></label>
      </div>
      <button disabled={busy}>{busy ? "Saving…" : "Log change"}</button>
      {message && <p role="alert" className="result-bad">{message}</p>}
    </form>
    <section className="card"><h2>Recent changes</h2>
      {data ? <History changes={data.changes} /> : <p role="status">{error ?? "Loading changes…"}</p>}
    </section>
  </>;
}
