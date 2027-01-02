import { accessLabels, SetupSummary, type WebsiteGrant } from "../components/WebsiteAccess";
import { useEffect, useState } from "react";
import { api, errText, type Connector } from "../api";
import { CopyButton } from "../components/CopyButton";

interface Connection {
  id: string;
  clientId: string;
  scope: string[];
  metadata: { mode?: keyof typeof accessLabels; name: string; grants?: Record<string, string[]>; redirectHost: string; onboarding?: WebsiteGrant["onboarding"]; submissions?: WebsiteGrant["submissions"] };
}

export function AgentConnections({ connectors }: { connectors: Connector[] }) {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [error, setError] = useState("");
  const endpoint = location.origin + "/mcp";
  async function load(next?: string) {
    const { res, data } = await api<{ items: Connection[]; cursor?: string }>("/api/agent-connections" + (next ? "?cursor=" + encodeURIComponent(next) : ""));
    if (!res.ok) throw new Error(errText(data, "Could not load agent connections."));
    setConnections(previous => next ? [...previous, ...data.items] : data.items);
    setCursor(data.cursor);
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
      <p>Add this URL as a remote MCP server in your client. Choose a website and keep Manage this site for automatic setup and submissions. Reconnect to change an existing grant.</p>
      <div className="agent-endpoint"><code>{endpoint}</code><CopyButton value={endpoint} label="Copy URL" /></div>
    </section>
    <section className="card">
      <h2>Your connected agents</h2>
      {error && <p role="alert">{error}</p>}
      {!connections.length && <p className="muted">Your approved connections will appear here.</p>}
      <ul className="token-list">
        {connections.map(({ id, scope, metadata }) => <li key={id}>
          <div><strong>{metadata.name}</strong><small>{metadata.redirectHost} · {accessLabels[metadata.mode ?? "direct"]} · {scope.includes("write") ? "Read and write" : "Read only"}</small>
            <small>{metadata.grants ? Object.entries(metadata.grants).map(([ns, sites]) => {
              const name = connectors.find(connector => connector.namespace === ns)?.name ?? ns;
              return sites.length ? `${name} (${sites.join(", ")})` : name;
            }).join(" · ") : "All connected tools"}</small><SetupSummary setup={metadata.onboarding} submissions={metadata.submissions} /></div>
          <button type="button" className="danger" onClick={() => void revoke(id).catch(showError)}>Revoke</button>
        </li>)}
      </ul>
      {cursor && <button onClick={() => void load(cursor).catch(showError)}>Load more</button>}
    </section>
  </>;
}
