import { useState } from "react";
import type { Brief, Selection } from "../../../src/coverage/model";
import type { PageView } from "../../../src/pages/model";
import { Link } from "../components/nav";
import { field, pagePath, rootPath, useData, workspace } from "../sites/client";
import { External } from "../sites/FindingView";
import { count } from "../sites/Numbers";
import { Progress, quantity, useAction, when } from "../sites/shared";

interface Props { site: string; brief: Brief; reload: () => void }

function SelectPage({ site, brief, url, reload, close }: Props & { url: string; close: () => void }) {
  const { data, error, reload: retry } = useData<PageView>("get_page",{ site_url: site,url });
  const save = useAction();
  if (!data) return <Progress error={error} retry={retry} />;
  const page = data.inventory;
  const mapped = brief.target?.url === url;
  const eligible = page && page.expectation === "index" && (!page.canonical || page.canonical === url);
  return <section className="card card-accent">
    <div className="card-head"><h2>Review the page</h2><button className="ghost btn-small" onClick={close}>Cancel</button></div>
    <External url={url} />
    {eligible ? <form onSubmit={save.submit(async form => {
      await workspace("set_answer_target",{ site_url: site,prompt_id: brief.item.id,revision: brief.item.target_revision,
        url,page_revision: page.revision,proof: field(form,"proof"),note: field(form,"note") });
      reload();
    })}>
      <p><strong>{page.title || url}</strong> · revision {page.revision}</p>
      <p>Read the live page first. Choose only evidence that supports this buyer’s question. The note is shared with every agent on this site.</p>
      <label>Firsthand evidence<select name="proof" defaultValue={mapped ? brief.proof ?? "" : ""}>
        <option value="">Still needs evidence</option>
        {page.evidence.map((text,i) => <option key={i} value={text}>{text}</option>)}
      </select></label>
      <small><Link href={pagePath(site,url)}>Review or add evidence in the inventory</Link></small>
      <label>Why this page fits<textarea required name="note" maxLength={600} rows={3} defaultValue={mapped ? brief.target?.note : ""}
        placeholder="What did you verify, and what would make this answer more useful?" /></label>
      <button disabled={save.busy}>Save page choice</button>
      {save.status}
    </form> : <p>Choose a tracked indexable page that serves as its own canonical. <Link href={pagePath(site,url)}>Review inventory</Link></p>}
  </section>;
}

function Match({ site, page, select, selected }: { site: string; page: Selection; select: () => void; selected: boolean }) {
  return <article className="lab-item">
    <div className="card-head">
      <div><strong>{page.title || "Page match"}</strong><br /><Link href={pagePath(site,page.url)}>{page.url.slice(site.length-1)}</Link></div>
      {page.revision ? <button className="ghost btn-small" onClick={select}>{selected ? "Review choice" : "Review match"}</button> :
        <Link href={pagePath(site,page.url)}>Add to inventory</Link>}
    </div>
    <div className="property-tags">
      {page.citations > 0 && <span>Cited in {quantity(page.citations,"answer")}</span>}
      {page.same_topic && <span>Same topic</span>}
      {page.overlap.length > 0 && <span>Shared words · {page.overlap.join(", ")}</span>}
      {!!page.revision && <span>{page.proof_count} evidence entries</span>}
    </div>
    {page.google && <p className="small">Matched Google queries · {count(page.google.impressions)} impressions · {count(page.google.clicks)} clicks</p>}
    {page.bing != null && <p className="small">Matched Bing query and page pairs · {count(page.bing)} citations</p>}
    {page.traffic && <p className="small">All landing traffic · {count(page.traffic.sessions)} sessions · {count(page.traffic.key_events)} key events</p>}
  </article>;
}

export function Target({ site, brief, reload }: Props) {
  const [url,select] = useState("");
  const [entry,set] = useState("");
  const [confirm,asking] = useState(false);
  const clear = useAction();
  const { target, item } = brief;
  const parsed = URL.parse(entry,site);
  const valid = entry.trim() && parsed && parsed.href.startsWith(site) && parsed.href.length <= 900 && !/[?#@]|%40/i.test(parsed.href);
  if (url) return <SelectPage site={site} brief={brief} url={url} reload={reload} close={() => select("")} />;
  return <section className="card">
    <h2>Answer page</h2>
    {target?.url ? <>
      <p><Link href={pagePath(site,target.url)}>{target.url}</Link> · chosen {when(target.updated_at)}</p>
      <p>{target.note}</p>
      {brief.proof && <blockquote>{brief.proof}</blockquote>}
      {item.state === "recheck" && <p className="note-banner">This selection needs another review. Check the current inventory and page before reusing it.</p>}
      {confirm ? <div className="row">
        <button className="danger btn-small" disabled={clear.busy} onClick={() => void clear.run(async () => {
          await workspace("set_answer_target",{ site_url: site,prompt_id: item.id,revision: item.target_revision,clear: true });
          reload();
        })}>Confirm removal</button>
        <button className="ghost btn-small" onClick={() => asking(false)}>Cancel</button>
      </div> : <button className="ghost btn-small" onClick={() => asking(true)}>Remove choice</button>}
      {clear.status}
    </> : <p className="muted">No page selected. Inspect the suggestions or choose another page.</p>}
    {brief.pages.map(page => <Match site={site} key={page.url} page={page} selected={target?.url === page.url} select={() => select(page.url)} />)}
    <form className="lab-item" onSubmit={e => { e.preventDefault(); if (valid) select(parsed!.href); }}>
      <label>Other page on this site<input placeholder="/pricing" value={entry} onChange={e => set(e.target.value)} /></label>
      <button className="ghost btn-small" disabled={!valid}>Review another page</button>
      <Link className="small" href={rootPath(site,"pages")}>Browse pages</Link>
    </form>
  </section>;
}
