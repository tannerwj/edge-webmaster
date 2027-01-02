import { useEffect, useState } from "react";
import { api, errText, fmtDate, type Connector, type WebsiteAssignment, type WebsitePermission } from "../api";
import { AssignedWebsites } from "../components/AssignedWebsites";
import { accessLabels } from "../components/WebsiteAccess";
import { CopyButton } from "../components/CopyButton";

interface Connection {
  id: string;
  connectionCode?: string;
  label?: string;
  assignment?: WebsiteAssignment;
  createdAt: number;
  expiresAt?: number;
  lastUsedAt?: number;
  lastConnectedAt?: number;
  lastTool?: string;
  lastSuccess?: boolean;
  scope: string[];
  metadata: Partial<WebsitePermission> & { mode?: keyof typeof accessLabels; name: string; redirectHost: string };
}

const title = (c: Connection) => c.assignment?.label || c.label || c.metadata.name;
const used = (c: Connection) => c.lastUsedAt || 0;
const expired = (c: Connection) => !!c.expiresAt && c.expiresAt * 1000 <= Date.now();
const hosts = (c: Connection) => c.assignment?.websites.flatMap(w => w.grants.sites ?? []) ?? c.metadata.grants?.sites ?? [];
const url = "/api/agent-connections";

function Stamp({ value }: { value: number }) {
  const age = Math.max(0, Date.now()/1000 - value);
  const relative = age < 60 ? "Just now" : age < 3600 ? Math.floor(age/60) + "m ago" :
    age < 86400 ? Math.floor(age/3600) + "h ago" : Math.floor(age/86400) + "d ago";
  return <time dateTime={new Date(value*1000).toISOString()}>{relative}<small>{fmtDate(value)}</small></time>;
}

type Change = (value?: Partial<Connection>) => void;
function ConnectionRow({ c, connectors, change }: { c: Connection; connectors: Connector[]; change: Change }) {
  const [action, setAction] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { grants, name, mode, redirectHost } = c.metadata;
  const writer = c.scope.includes("write");
  const site = mode === "site";
  const path = url + "?id=" + encodeURIComponent(c.id);
  const code = c.connectionCode ?? c.id.slice(-10);
  function choose(next: string) {
    setError("");
    setAction(next);
  }
  async function submit(label?: string) {
    setBusy(true);
    const { res, data } = await api<{ label?: string }>(path, label === undefined ? { method: "DELETE" } :
      { method: "PATCH", body: JSON.stringify({ label }) });
    setBusy(false);
    if (!res.ok) return setError(errText(data, "Could not update this connection. Refresh the list."));
    choose("");
    change(label === undefined ? undefined : { label: data.label });
  }
  return <li>
    <div>
      <div className="grant-title">
        <strong>{title(c)}</strong><code>{code}</code>
        {expired(c) && <span className="pill pill-bad">Expired</span>}
      </div>
      <small>{title(c) !== name && name + " · "}{redirectHost} · {site ? "Selected websites" :
        accessLabels[mode ?? "direct"] + (writer ? " · Read and write" : " · Read only")}
        {c.expiresAt && !expired(c) && " · Expires " + fmtDate(c.expiresAt)}</small>
      <dl className="grant-times">
        <div><dt>Last used</dt><dd>{c.lastUsedAt ? <Stamp value={c.lastUsedAt} /> :
          c.connectionCode ? "No tool calls recorded" : "History unavailable"}</dd></div>
        <div><dt>Last connected</dt><dd>{c.lastConnectedAt ? <Stamp value={c.lastConnectedAt} /> : "Not recorded"}</dd></div>
        <div><dt>Approved</dt><dd><Stamp value={c.createdAt} /></dd></div>
      </dl>
      {c.lastTool && <small>Last tool · <code>{c.lastTool}</code> · {c.lastSuccess ? "Succeeded" : "Failed"}</small>}
      {site ? <AssignedWebsites canLabel url={path} writable={writer} original={c.metadata} assignment={c.assignment}
        expired={expired(c)} update={assignment => change({ assignment })} /> :
        <small>{grants ? Object.entries(grants).map(([ns, links]) => {
          const connector = connectors.find(item => item.namespace === ns)?.name ?? ns;
          return links.length ? connector + " (" + links.join(", ") + ")" : connector;
        }).join(" · ") : "All connected tools"}</small>}
      {action === "label" && <form className="row" onSubmit={e => {
        e.preventDefault();
        const label = new FormData(e.currentTarget).get("label");
        if (typeof label === "string") void submit(label);
      }}>
        <label>Connection label<input defaultValue={c.label ?? ""} name="label" maxLength={80} /></label>
        <button disabled={busy}>Save label</button>
        <button disabled={busy} className="ghost" type="button" onClick={() => choose("")}>Cancel</button>
      </form>}
      {action === "revoke" && <div className="grant-confirm">
        Revoke <strong>{title(c)}</strong> <code>{code}</code>? This disconnects this grant and withdraws its pending submissions. Saved sites and reports stay in place.
        <div className="row">
          <button className="danger" disabled={busy} onClick={() => void submit()}>Confirm revoke</button>
          <button className="ghost" disabled={busy} onClick={() => choose("")}>Cancel</button>
        </div>
      </div>}
      {error && <p role="alert">{error}</p>}
    </div>
    {!action && <div className="grant-actions">
      {!site && !expired(c) && c.connectionCode && <button className="ghost" onClick={() => choose("label")}>Rename</button>}
      <button className="danger" onClick={() => choose("revoke")}>Revoke</button>
    </div>}
  </li>;
}

export function AgentConnections({ connectors }: { connectors: Connector[] }) {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("recent");
  const endpoint = location.origin + "/mcp";
  async function load(next?: string) {
    setLoading(true);
    setError("");
    try {
      const { res, data } = await api<{ items: Connection[]; cursor?: string }>(url + (next ? "?cursor=" + encodeURIComponent(next) : ""));
      if (!res.ok) return setError(errText(data, "Could not load agent connections."));
      setConnections(previous => [...new Map([...(next ? previous : []), ...data.items].map(c => [c.id,c])).values()]);
      setCursor(data.cursor);
    } finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  const visible = connections.filter(c => [title(c), c.connectionCode, c.metadata.name, c.metadata.redirectHost, ...hosts(c)]
    .join(" ").toLowerCase().includes(query.trim().toLowerCase())).sort((a,b) => {
      if (sort === "oldest") return a.createdAt - b.createdAt;
      if (sort === "newest") return b.createdAt - a.createdAt;
      if (sort === "least") return used(a) - used(b) || a.createdAt - b.createdAt;
      return used(b) - used(a) || b.createdAt - a.createdAt;
    });
  return <>
    <details className="card" open={!connections.length}>
      <summary>Connect an agent</summary>
      <p>Add this MCP server in your client. Give each agent a label and choose the websites it manages.</p>
      <div className="agent-endpoint"><code>{endpoint}</code><CopyButton value={endpoint} label="Copy URL" /></div>
    </details>
    <section className="card">
      <div className="card-head grant-head">
        <h2>Your connected agents ({connections.length}{cursor && "+"})</h2>
        <button className="ghost btn-small" type="button" disabled={loading} onClick={() => void load()}>
          {loading ? "Refreshing…" : "Refresh connections"}</button>
      </div>
      <p className="small muted">Ask an agent for its <code>connection_code</code> from <code>search_tools</code> to match it here. New connections may take a moment to appear.</p>
      <div className="grant-filters">
        <input type="search" aria-label="Find connections" placeholder="Search name, website or code" value={query} onChange={e => setQuery(e.target.value)} />
        <select aria-label="Sort connections" value={sort} onChange={e => setSort(e.target.value)}>
          <option value="recent">Recently used first</option><option value="least">Least recently used first</option>
          <option value="newest">Newest approvals first</option><option value="oldest">Oldest approvals first</option>
        </select>
      </div>
      <details className="small muted grant-note"><summary>How to read activity</summary>
        Last used counts tool calls, including failures. Last connected records session starts since this update.
        Missing history doesn’t mean a connection is unused.</details>
      {error && <p role="alert">{error}</p>}
      {!loading && !visible.length && <p className="muted">{connections.length ? "No matches in the loaded connections." : "Your approved connections will appear here."}</p>}
      <ul className="token-list grant-list">
        {visible.map(c => <ConnectionRow key={c.id} c={c} connectors={connectors} change={value =>
          setConnections(prev => prev.flatMap(item => item.id !== c.id ? [item] : value ? [{...item, ...value}] : []))} />)}
      </ul>
      {cursor && <button disabled={loading} onClick={() => void load(cursor)}>Load more</button>}
    </section>
  </>;
}
