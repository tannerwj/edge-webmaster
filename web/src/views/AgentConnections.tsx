import { AssignedWebsites } from "../components/AssignedWebsites";
import { accessLabels, type WebsiteAssignment, type WebsiteGrant } from "../components/WebsiteAccess";
import { useEffect, useState } from "react";
import { api, errText, type Connector } from "../api";
import { CopyButton } from "../components/CopyButton";

interface Connection {
  id: string;
  clientId: string;
  assignment?: WebsiteAssignment;
  expiresAt?: number;
  scope: string[];
  metadata: { mode?: keyof typeof accessLabels; name: string; grants?: Record<string, string[]>; redirectHost: string; onboarding?: WebsiteGrant["onboarding"]; submissions?: WebsiteGrant["submissions"] };
}

export function AgentConnections({ connectors }: { connectors: Connector[] }) {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const endpoint = location.origin + "/mcp";
  async function load(next?: string) {
    setLoading(true);
    setError("");
    try {
      const { res, data } = await api<{ items: Connection[]; cursor?: string }>("/api/agent-connections" + (next ? "?cursor=" + encodeURIComponent(next) : ""));
      if (!res.ok) throw new Error(errText(data, "Could not load agent connections."));
      setConnections(previous => next ? [...previous, ...data.items] : data.items);
      setCursor(data.cursor);
    } finally { setLoading(false); }
  }
  const showError = (error: unknown) => setError(error instanceof Error ? error.message : "Could not manage agent connections.");
  useEffect(() => { void load().catch(showError); }, []);
  async function revoke(id: string) {
    const { res, data } = await api("/api/agent-connections?id=" + encodeURIComponent(id), { method: "DELETE" });
    if (!res.ok) throw new Error(errText(data, "Could not revoke connection."));
    setConnections(previous => previous.filter(item => item.id !== id));
  }
  return <>
    <section className="card">
      <h2>Connect an agent</h2>
      <p>Add this URL as a remote MCP server in your client. Choose a saved website, enter a new domain or select multiple websites. Keep Manage this site for automatic setup and submissions. You can change website access below.</p>
      <div className="agent-endpoint"><code>{endpoint}</code><CopyButton value={endpoint} label="Copy URL" /></div>
    </section>
    <section className="card">
      <div className="card-head"><h2>Your connected agents</h2>
        <button className="ghost btn-small" type="button" disabled={loading} onClick={() => void load().catch(showError)}>
          {loading ? "Refreshing…" : "Refresh connections"}</button></div>
      <p className="small muted">Just approved a connection? It can take a moment to appear. Refresh the list before reconnecting.</p>
      {error && <p role="alert">{error}</p>}
      {!loading && !connections.length && <p className="muted">Your approved connections will appear here.</p>}
      <ul className="token-list">
        {connections.map(({ id, scope, metadata, assignment, expiresAt }) => <li key={id}>
          <div><strong>{assignment?.label || metadata.name}</strong><small>{assignment?.label && metadata.name + " · "}{metadata.redirectHost} · {metadata.mode === "site" ? "Selected websites" : accessLabels[metadata.mode ?? "direct"] + (scope.includes("write") ? " · Read and write" : " · Read only")}</small>
            {metadata.mode === "site" ? <AssignedWebsites canLabel url={"/api/agent-connections?id=" + encodeURIComponent(id)}
              writable={scope.includes("write")} original={metadata} assignment={assignment} expired={!!expiresAt && expiresAt * 1000 <= Date.now()}
              update={next => setConnections(prev => prev.map(c => c.id === id ? { ...c, assignment: next } : c))} /> :
            <small>{metadata.grants ? Object.entries(metadata.grants).map(([ns, sites]) => {
              const name = connectors.find(connector => connector.namespace === ns)?.name ?? ns;
              return sites.length ? `${name} (${sites.join(", ")})` : name;
            }).join(" · ") : "All connected tools"}</small>}</div>
          <button type="button" className="danger" onClick={() => void revoke(id).catch(showError)}>Revoke</button>
        </li>)}
      </ul>
      {cursor && <button disabled={loading} onClick={() => void load(cursor).catch(showError)}>Load more</button>}
    </section>
  </>;
}
