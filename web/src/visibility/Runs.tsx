import { useState } from "react";
import { ENGINES, type Approval, type EngineConfig, type Run } from "../../../src/visibility/model";
import { Link } from "../components/nav";
import { CopyButton } from "../components/CopyButton";
import { field, useData, workspace, type Context } from "../sites/client";
import { Pages, Progress, useAction, when } from "../sites/shared";
import { evidence, PromptPicker } from "./shared";

type Ledger = { engines: EngineConfig[]; approvals: Approval[]; runs: Run[]; next: number | null; now: number };
type Props = { site_url: string; engines: EngineConfig[]; reload: () => void };

function Engines({ site_url, engines, reload }: Props) {
  const [engine, choose] = useState<string>(ENGINES.find(name => !engines.some(c => c.engine === name)) ?? ENGINES[0]);
  const existing = engines.find(e => e.engine === engine);
  const { submit, status, busy, run } = useAction();
  return <section className="card">
    <h2>Answer engines</h2>
    <p className="muted">Connect a key for this site. Each engine has a daily request limit, reset at midnight UTC. Set a spending limit with your provider as well.</p>
    {engines.map(e => <div className="lab-item" key={e.config_id}>
      <div className="card-head"><div><strong>{e.engine} · {e.model}</strong>
        <small>{e.used_today} of {e.daily_cap} attempts today · Connected {when(e.updated_at)}</small></div>
        <button className="danger btn-small" disabled={busy} onClick={() => run(async () => {
          if (!confirm("Remove this site’s key and cancel future approvals for " + e.engine + "? Saved answers will remain.")) return;
          await workspace("disconnect_engine", { site_url, config_id: e.config_id });
          reload();
        })}>Disconnect {e.engine}</button></div>
    </div>)}
    <details open={!engines.length}>
      <summary>Connect or replace an engine</summary>
      <form onSubmit={submit(async (form, el) => {
        if (existing && !confirm("Replacing this connection invalidates all its approvals. Continue?")) return;
        await workspace("configure_engine", { site_url, engine, model: field(form, "model"), daily_cap: Number(field(form, "cap")),
          key: field(form, "key"), config_id: existing?.config_id });
        el.reset(); reload();
      })}>
        <div className="site-fields">
          <label>Provider<select value={engine} onChange={e => choose(e.target.value)}>
            {ENGINES.map(e => <option key={e}>{e}</option>)}</select></label>
          <label>Model ID<input key={engine} name="model" defaultValue={existing?.model} maxLength={100}
            placeholder={engine === "OpenAI" ? "Model with web search" : "provider/model"} required /></label>
          <label>API key<input type="password" name="key" autoComplete="new-password" required maxLength={4096} /></label>
          <label>Daily attempt limit<input key={engine + "-cap"} type="number" min={1} max={100} name="cap" defaultValue={existing?.daily_cap ?? 5} required /></label>
        </div>
        <small>Keys are encrypted. Agents cannot read the key or approve spending. Saving makes no provider request.</small>
        <button disabled={busy}>{existing ? "Replace connection" : "Save connection"}</button>
      </form>
    </details>{status}
  </section>;
}

function Authorize({ site_url, engines, reload }: Props) {
  const { submit, busy, status } = useAction();
  return <section className="card">
    <h2>Authorize a question</h2>
    <p>Each attempt sends the saved question, market and language to the selected provider with a web search instruction. Check the exact text before approving.</p>
    <form onSubmit={submit(async form => {
      await workspace("approve_runs", {
        site_url, prompt_id: field(form, "prompt_id"), config_id: field(form, "config_id"), max_runs: Number(field(form, "max_runs")),
        interval_hours: Number(field(form, "interval_hours")), expires_in_days: Number(field(form, "days")),
        allow_agents: form.has("agents"), confirm_cost: form.has("cost"),
      });
      reload();
    })}>
      <PromptPicker site_url={site_url} preset={new URLSearchParams(location.search).get("prompt") ?? undefined} />
      <div className="site-fields">
        <label>Engine and model<select name="config_id" required>
          {engines.map(e => <option value={e.config_id} key={e.config_id}>{e.engine} · {e.model}</option>)}
        </select></label>
        <label>Maximum attempts<input required type="number" name="max_runs" min={1} max={30} defaultValue={1} /></label>
        <label>Minimum hours between attempts<input required type="number" name="interval_hours" min={0} max={168} defaultValue={24} /></label>
        <label>Expires in days<input required type="number" name="days" min={1} max={90} defaultValue={7} /></label>
      </div>
      <label className="inline-check"><input type="checkbox" name="agents" />Allow any agent with write access to this site to run this approval</label>
      <label className="inline-check"><input type="checkbox" name="cost" required />I approve provider charges, including possible charges for failed requests</label>
      <small>Approvals set limits. Each attempt needs a separate request from you or an authorized agent.</small>
      <button disabled={busy}>Create approval</button>{status}
    </form>
  </section>;
}

function Permission({ row: p, site_url, reload, now }: { row: Approval; site_url: string; reload: () => void; now: number }) {
  const { busy, run, status } = useAction();
  const [request] = useState(() => crypto.randomUUID());
  const ready = !!p.available_at && p.available_at <= now;
  return <article className="lab-item">
    <div className="card-head"><strong>{p.engine} · {p.model}</strong>
      <span className="pill pill-off">{p.allow_agents ? "Agents + dashboard" : "Dashboard only"}</span></div>
    <p>{p.question}</p>
    <small>{[p.market, p.language, p.attempts + " of " + p.max_runs + " used", "Expires " + when(p.expires_at)].filter(Boolean).join(" · ")}</small>
    {!ready && <small>{p.available_at ? "Next available " + when(p.available_at) : "Paused or no time left for another run"}</small>}
    <div className="row">
      <button disabled={busy || !ready} onClick={() => run(async () => {
        if (!confirm("Use one paid attempt on " + p.engine + " for this question?")) return;
        await workspace("run_approved", { site_url, approval_id: p.id, request_id: request });
        reload();
      })}>{busy ? "Working…" : "Run once"}</button>
      {!!p.allow_agents && <CopyButton value={p.id} label="Copy approval ID" />}
      <button className="ghost btn-small" disabled={busy} onClick={() => run(async () => {
        if (!confirm("Revoke all remaining attempts on this approval?")) return;
        await workspace("revoke_runs", { site_url, approval_id: p.id }); reload();
      })}>Revoke</button>
    </div>{status}
  </article>;
}

function History({ site_url, rows }: { site_url: string; rows: Run[] }) {
  if (!rows.length) return null;
  return <section className="card">
    <h2>Recent attempts</h2>
    {rows.map(r => <article className="lab-item" key={r.id}>
      <div className="card-head"><strong>{r.engine} · {r.model}</strong>
        {r.answer_id ? <Link href={evidence(site_url, r.answer_id)}>Review answer →</Link> :
          <span className="pill pill-warn">{r.status === "reserved" ? "Outcome pending" : "Failed"}</span>}
      </div>
      <p>{r.question}</p><small>{when(r.started_at)} · {r.origin}</small>
      {r.detail && <p role="status" className="result-bad">{r.detail}</p>}
    </article>)}
  </section>;
}

export function Runs({ site }: { site: Context }) {
  const site_url = site.site_url;
  const [offset, change] = useState(0);
  const { data, error, reload } = useData<Ledger>("list_approvals", { site_url, offset });
  if (!data) return <Progress error={error} retry={reload} />;
  const props = { site_url, reload, engines: data.engines };
  return <>
    <Engines {...props} />
    {!!data.engines.length && <section className="card">
      <div className="card-head"><h2>Active approvals</h2><button className="ghost btn-small" onClick={reload}>Refresh status</button></div>
      {!data.approvals.length && <p className="muted">No remaining approvals on this page.</p>}
      {data.approvals.map(p => <Permission key={p.id} site_url={site_url} reload={reload} now={data.now} row={p} />)}
      <Pages offset={offset} next={data.next} change={change} step={20} />
    </section>}
    <History site_url={site_url} rows={data.runs} />
    {!!data.engines.length && <Authorize {...props} />}
  </>;
}
