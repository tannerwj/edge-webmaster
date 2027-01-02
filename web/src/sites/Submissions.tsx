import { useState } from "react";
import { OPERATIONS, STATES, type Operation, type Queue } from "../../../src/actions/model";
import type { Site, SiteChange } from "../../../src/sites/model";
import { Link, navigate } from "../components/nav";
import { CopyButton } from "../components/CopyButton";
import { field, lines, rootPath, useData, workspace } from "./client";
import { Pages, Progress, quantity, useAction, when } from "./shared";
import { Submission } from "./Submission";

function fromSitemap(site:string, operations:Operation[]) {
  const search = new URLSearchParams(location.search);
  const url = search.get("sitemap") ?? "";
  const parsed = URL.parse(url);
  if (!parsed || parsed.href!==url || parsed.origin+"/"!==site || url.length>700 || /[?#@]|%40/i.test(url) || parsed.pathname.startsWith("//")) return;
  const maps = operations.filter(op=>OPERATIONS[op].sitemap);
  const operation = maps.find(op=>OPERATIONS[op].provider===search.get("provider")) ?? maps[0];
  if (operation) return { operation,url };
}

function Prepare({ site, change }: { site: Site; change?: SiteChange }) {
  const [external] = useState(() => "dashboard-" + crypto.randomUUID());
  const available = (Object.keys(OPERATIONS) as Operation[]).filter(op => site.properties[OPERATIONS[op].provider]);
  const suggested = change ? undefined : fromSitemap(site.site_url,available);
  const [operation, set] = useState<Operation | undefined>(change ? available.find(op => !OPERATIONS[op].sitemap) : suggested?.operation ?? available[0]);
  const save = useAction();
  const submit = save.submit(async form => {
    const result = await workspace<{ review_path: string }>("propose_action", {
      site_url: site.site_url, operation, change_id: change?.id, external_id: external,
      urls: lines(field(form, "urls")), reason: field(form, "reason"),
    });
    navigate(result.review_path);
    window.scrollTo({ top: 0 });
  });
  return <section className="card">
    <div className="card-head"><h2>Prepare a submission</h2><Link href={rootPath(site.site_url, "actions")}>Cancel</Link></div>
    {!available.length ? <p><Link href={rootPath(site.site_url, "profile")}>Link Search Console, Bing or IndexNow</Link> before preparing a submission.</p> :
      <form onSubmit={submit}>
        <p className="muted">This creates a request for review. Nothing is sent until an owner approves it.</p>
        {change && <p>Linked change · {change.title}. Select only URLs from this update.</p>}
        <label>Submission type<select required value={operation ?? ""} onChange={e => set(e.target.value as Operation)}>
          <option value="" disabled>Choose an operation</option>
          {available.map(op => <option key={op} value={op}>{OPERATIONS[op].label}</option>)}
        </select></label>
        {operation && <p className="small muted">Target property · {site.properties[OPERATIONS[operation].provider]}</p>}
        <label>{operation && OPERATIONS[operation].sitemap ? "Exact sitemap URL" : "Changed public URLs · one per line, up to 50"}
          <textarea required rows={4} name="urls" defaultValue={change?.urls.join("\n") ?? suggested?.url} placeholder={site.site_url} /></label>
        <small>Use public addresses only. Remove personal data, preview keys and tracking parameters.</small>
        <label>Why submit this now?<textarea required name="reason" maxLength={800} rows={2} defaultValue={change?.title} /></label>
        <button disabled={!operation || save.busy}>Queue for review</button>
        {save.status}
      </form>}
  </section>;
}

function FromChange({ site, id }: { site: Site; id: string }) {
  const { data, error, reload } = useData<SiteChange>("get_change", { site_url: site.site_url, id });
  return data ? <Prepare site={site} change={data} /> : <Progress error={error} retry={reload} />;
}

function Inbox({ site_url }: { site_url: string }) {
  const [offset, go] = useState(0);
  const [status, select] = useState("");
  const { data, error, reload } = useData<Queue>("list_actions", { site_url, offset, status, limit: 15 });
  const path = rootPath(site_url, "actions");
  const task = `For ${site_url}, check sites.list_changes and sites.list_actions. Verify what changed and which URLs are public. For a justified submission check sites.readiness.can_submit. If allowed, use sites.submit_action to send. Otherwise use sites.propose_action and return review_url. Use exact URLs, reason, change_id if applicable and a stable external_id per provider and release. Check receipts and never retry uncertain delivery.`;
  return <>
    <section className="card">
      <div className="card-head"><h2>Submission queue</h2><Link className="btn-link" href={path + "/new"}>Prepare submission</Link></div>
      <p className="muted">Track automatic sends and review pending requests. Pending requests expire after 24 hours.</p>
      <div className="card-head">
        <select aria-label="Submission status" className="compact-select" value={status} onChange={e => { select(e.target.value); go(0); }}>
          <option value="">All statuses</option>{STATES.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <div className="row"><CopyButton label="Copy submission task" value={task} /><button type="button" className="ghost btn-small" onClick={reload}>Refresh</button></div>
      </div>
      {!data ? <Progress error={error} retry={reload} /> : <>
        {!data.actions.length && <p>No requests in this view.</p>}
        {data.actions.map(a => <article className="finding" key={a.id}>
          <div className="card-head"><Link href={path + "/" + a.id}>{OPERATIONS[a.operation].label} →</Link>
            <span className={"pill " + (a.status === "pending" || a.status === "uncertain" ? "pill-warn" : "pill-off")}>{a.status}</span></div>
          <p>{a.first_url}{a.count > 1 && " and " + quantity(a.count - 1, "other URL")}</p>
          <small><bdi>{a.requested_by}</bdi> · {when(a.created_at)}{a.status === "pending" && " · Expires " + when(a.expires_at)}</small>
        </article>)}
        <Pages offset={offset} next={data.next} step={15} change={go} />
      </>}
    </section>
  </>;
}

export function Submissions({ site, section }: { site: Site; section?: string }) {
  if (!section) return <Inbox site_url={site.site_url} />;
  if (section !== "new") return <Submission site_url={site.site_url} id={section} />;
  const id = new URLSearchParams(location.search).get("change");
  return id ? <FromChange site={site} id={id} /> : <Prepare site={site} />;
}
