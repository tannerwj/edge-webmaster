import { useState } from "react";
import { OPERATIONS, type Action } from "../../../src/actions/model";
import { CopyButton } from "../components/CopyButton";
import { Link } from "../components/nav";
import { field, labels, rootPath, useData, workspace } from "./client";
import { Progress, quantity, useAction, when } from "./shared";

type Decision = "send" | "reject" | "resolve";

function Decide({ action: a, reload }: { action: Action; reload: () => void }) {
  const [decision, setDecision] = useState<Decision | null>(a.status === "uncertain" ? "resolve" : null);
  const [confirm, setConfirm] = useState("");
  const host = new URL(a.site_url).hostname;
  const save = useAction();
  const submit = save.submit(async form => {
    if (!decision) return;
    await workspace(decision + "_action", { site_url: a.site_url, id: a.id, digest: a.digest,
      note: field(form, "note"), confirm, result: decision === "resolve" ? field(form, "result") : undefined });
    reload();
  });
  if (!decision) return <section className="card">
    <h2>Owner review</h2>
    <p>Check every URL and confirm the change is public. This request expires {when(a.expires_at)}.</p>
    <div className="row">
      <button onClick={() => setDecision("send")}>Review and send</button>
      <button className="ghost" onClick={() => setDecision("reject")}>Reject</button>
    </div>
  </section>;
  const resolving = decision === "resolve";
  const rejecting = decision === "reject";
  return <form className="card" onSubmit={submit} key={decision}>
    <h2>{resolving ? "Confirm the provider outcome" : rejecting ? "Reject submission" : "Confirm submission"}</h2>
    {resolving && <>
      <p>Check directly with the provider. Resolving a receipt records your finding without sending another request.</p>
      <label>Provider check<select name="result" required defaultValue=""><option value="">Select the outcome</option>
        <option value="confirmed">Received by provider</option><option value="dismissed">Verified as undelivered</option></select></label>
    </>}
    {decision === "send" && <p>This sends {quantity(a.urls.length, "URL")} to {labels[a.provider]} using the linked property.
      Submission uses provider quota. Acceptance does not guarantee indexing.</p>}
    <label>{resolving ? "Evidence from the provider" : rejecting ? "Reason for rejection" : "Decision note (optional)"}
      <textarea name="note" rows={2} maxLength={500} required={decision !== "send"} /></label>
    {!rejecting && <label>Type <strong>{host}</strong> to confirm
      <input autoComplete="off" spellCheck={false} required value={confirm} onChange={e => setConfirm(e.target.value)} /></label>}
    <div className="row"><button disabled={save.busy || (!rejecting && confirm !== host)} className={rejecting ? "danger" : ""}>
      {save.busy ? "Working…" : resolving ? "Record outcome" : rejecting ? "Reject request" : "Approve and send once"}</button>
      {!resolving && <button type="button" disabled={save.busy} className="ghost" onClick={() => { setDecision(null); setConfirm(""); }}>Cancel</button>}
    </div>
    {save.status}
  </form>;
}

export function Submission({ site_url, id }: { site_url: string; id: string }) {
  const { data: a, error, reload } = useData<Action>("get_action", { site_url, id });
  return <>
    <div className="card-head"><Link href={rootPath(site_url, "actions")}>← All submissions</Link>
      <CopyButton label="Copy review link" value={location.href} /></div>
    {!a ? <Progress error={error} retry={reload} /> : <>
      <section className="card">
        <div className="card-head"><h2>{OPERATIONS[a.operation].label}</h2>
          <span className={"pill " + (a.status === "succeeded" ? "pill-ok" : "pill-off")}>{a.status}</span></div>
        <div className="site-fields">
          <div><small>Target property</small><code>{a.property}</code></div>
          <div><small>Requested by</small><bdi>{a.requested_by}</bdi> · {when(a.created_at)}</div>
        </div>
        <small>Submitted reason</small><p dir="auto">{a.reason}</p>
        <h3>{quantity(a.urls.length, "URL")} in this request</h3>
        <ol className="action-urls">{a.urls.map(url => <li key={url}><code dir="ltr">{url}</code></li>)}</ol>
        <div className="row"><CopyButton label="Copy URLs" value={a.urls.join("\n")} />
          {a.change_id && <Link href={rootPath(site_url, "changes") + "?id=" + a.change_id}>View linked change →</Link>}</div>
        <details><summary>Request details</summary><p>External ID · <code>{a.external_id}</code></p>
          <p>Site revision · {a.site_revision}</p><p>SHA-256 · <code>{a.digest}</code></p></details>
      </section>
      {a.status !== "pending" && <section className="card">
        <div className="card-head"><h2>Outcome</h2><small>{when(a.updated_at)}</small></div>
        {a.receipt && <p>{a.receipt}</p>}
        {a.decision && <p>Decision · {a.decision}</p>}
        {a.status === "sending" && <p>Submission in progress. Refresh to check the receipt. After ten minutes you can record a provider check.</p>}
        {a.status === "expired" && <p>The approval window ended. No submission was sent.</p>}
        <button className="ghost btn-small" onClick={reload}>Refresh receipt</button>
      </section>}
      {(a.status === "pending" || a.status === "uncertain") && <Decide action={a} reload={reload} />}
    </>}
  </>;
}
