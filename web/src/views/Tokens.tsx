import { AssignedWebsites } from "../components/AssignedWebsites";
import { needsWebsite, websiteSettings, WebsiteAccess, accessLabels, type WebsiteGrant } from "../components/WebsiteAccess";
import { AgentConnections } from "./AgentConnections";
import { TokenGrants, type Selections } from "../components/TokenGrants";
import { useCallback, useEffect, useState } from "react";
import { api, errText, fmtDate, type AgentToken, type Connector } from "../api";
import { CopyButton } from "../components/CopyButton";

export function Tokens({ agentOAuth, connectors }: { agentOAuth: boolean; connectors: Connector[] }) {
  const initial = new URLSearchParams(location.search).get("site") ?? "";
  const [mode, setMode] = useState("site");
  const [sites, setSites] = useState<(WebsiteGrant | null)[]>([null]);
  const [generation, setGeneration] = useState(0);
  const [days, setDays] = useState(90);
  const [creating, setCreating] = useState(false);
  const [tokens, setTokens] = useState<AgentToken[]>([]);
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<Selections | null>(null);
  const [level, setLevel] = useState("managed");
  const scope = level === "read" ? "read" : "write";
  const incomplete = mode === "site" && sites.some(site => needsWebsite(site, level));
  const [rawToken, setRawToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { res, data } = await api<{ tokens?: AgentToken[] }>("/api/tokens");
    if (res.ok) setTokens(data.tokens ?? []);
    else setError(errText(data, "Could not load tokens."));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    if (creating || incomplete) return;
    setRawToken(null);
    const access = mode === "site" ? { websites: sites.map(site => websiteSettings(site!, level)) } : {
      grants: selected && Object.fromEntries(Object.entries(selected).map(([ns, text]) => [ns, text.split(/\n/).map(s => s.trim()).filter(Boolean)])),
    };
    setCreating(true);
    try {
      const { res, data } = await api<{ token?: string; error?: string }>("/api/tokens", {
        method: "POST",
        body: JSON.stringify({ name, scope, mode, expires_in_days: days, ...access }),
      });
      if (res.ok && data.token) {
        setRawToken(data.token);
        setError(null);
        setName("");
        if (mode === "site") { setSites([null]); setGeneration(v => v + 1); }
        void load();
      } else {
        setRawToken(null);
        setError(errText(data, "Failed to create token."));
      }
    } catch {
      setError("Could not reach the Worker. Check the token list before retrying.");
    } finally {
      setCreating(false);
    }
  };

  const revoke = async (id: string) => {
    const { res, data } = await api(`/api/tokens/${id}`, { method: "DELETE" });
    if (res.ok) { setRawToken(null); void load(); }
    else setError(errText(data, "Could not revoke this token."));
  };

  return (
    <div className="agent-page">
      <h1>Agent access</h1>
      {agentOAuth ? <AgentConnections connectors={connectors} /> : <section className="card">
        <h2>Connect an agent</h2>
        <div className="agent-endpoint"><code>{location.origin}/mcp</code><CopyButton value={location.origin + "/mcp"} label="Copy URL" /></div>
        <p>Use an automation token or <a href="https://github.com/tannerwj/edge-webmaster/blob/master/DEPLOY.md#enable-agent-sign-in">enable OAuth</a>.</p>
      </section>}
      <details className="legacy-agent-access" open={!agentOAuth || !!initial}>
        <summary>Automation tokens</summary>
        <section className="card">
          <h2>Create an automation token</h2>
          <p className="muted">For scheduled jobs and clients that use a token. Choose the access and lifetime, then use the same MCP URL above.</p>
          <form onSubmit={e => { e.preventDefault(); void create(); }}>
            <div className="setup-controls">
              <label>Token name<input placeholder="e.g. Search assistant" value={name} onChange={e => setName(e.target.value)} /></label>
              <label>Permissions<select value={level} onChange={e => {
                setLevel(e.target.value);
                setSites(list => list.map(site => site && { ...site, onboarding: undefined, submissions: undefined }));
              }}>
                {mode === "site" && <><option value="managed">Manage this site</option>
                  <option value="review">Manage with submission review</option></>}
                <option value="read">Read only</option><option value="write">{mode === "site" ? "Custom access" : "Read and write"}</option>
              </select></label>
              <label>Expires in<select value={days} onChange={e => setDays(Number(e.target.value))}>
                {[1, 7, 30, 90, 180, 365].map(day => <option key={day} value={day}>{day} {day === 1 ? "day" : "days"}</option>)}
              </select></label>
            </div>
            <label>Agent access<select value={mode} onChange={e => { setSites([null]); setMode(e.target.value); setLevel(e.target.value === "site" ? "managed" : "read"); }}>
              {Object.entries(accessLabels).map(([key, title]) => <option key={key} value={key}>{key === "site" ? "Selected websites" : title}</option>)}
            </select></label>
            {mode !== "site" && <p className="small muted">Connector reads can include every host in a shared property. Choose Selected websites for exact hosts.</p>}
            {mode !== "site" && scope === "write" && <p className="small">{mode === "direct"
              ? "Direct writers can change connected services, submit URLs and use delegated budgets within their grants."
              : "Writers can update workspace data, collect reports and queue submissions for review."}</p>}
            {mode === "site" ? <div key={generation}>
              {sites.map((site, index) => <WebsiteAccess key={index} initial={index === 0 ? initial : ""}
                value={site} change={next => setSites(list => list.map((s,i) => index === i ? next : s))} level={level}
                exclude={sites.flatMap((s,i) => i !== index && s ? [s.site_url] : [])} />)}
              <div className="row">
                <button type="button" disabled={incomplete} onClick={() => setSites(list => [...list, null])}>Add another website</button>
                {sites.length > 1 && <button type="button" onClick={() => setSites(list => list.slice(0,-1))}>Remove last website</button>}
              </div></div> :
              <TokenGrants connectors={connectors} selected={selected} change={setSelected} />}
            <button disabled={creating || incomplete || (mode !== "site" && selected !== null && !Object.keys(selected).length)}>{creating ? "Creating…" : "Create token"}</button>
          </form>
          {error && <div className="result result-bad">{error}</div>}
          {rawToken && (
            <div className="result">
              <span>Save this token now. It appears once.</span>
              <div className="row">
                <code className="token-value">{rawToken}</code>
                <CopyButton value={rawToken} label="Copy token" />
              </div>
              <details><summary>Client header settings</summary>
                <p>For clients that ask for HTTP headers, enter <code>Authorization</code> as the name and use this value.</p>
                <CopyButton value={`Bearer ${rawToken}`} label="Copy header value" />
              </details>
            </div>
          )}
        </section>
        <section className="card">
          <h2>Issued tokens</h2>
          {tokens.length > 0 ? (
            <ul className="token-list">
              {tokens.map(t => <li key={t.id}>
                <div><strong>{t.name}</strong><small>{t.assignment ? t.assignment.websites.length + " assigned" :
                    accessLabels[t.mode ?? "direct"] + (t.scope === "write" ? " · Read and write" : " · Read reports")} · {t.expires_at ? `${t.expires_at * 1000 <= Date.now() ? "Expired" : "Expires"} ${fmtDate(t.expires_at)}` : "No expiry (existing token)"}</small>
                  <small>Created {fmtDate(t.created_at)} · {t.last_used_at ? "Last used " + fmtDate(t.last_used_at) : "No recorded use"}</small>
                  {t.mode === "site" ? <AssignedWebsites url={"/api/tokens/" + t.id} writable={t.scope === "write"} original={t}
                    expired={!!t.expires_at && t.expires_at * 1000 <= Date.now()} assignment={t.assignment}
                    update={next => setTokens(list => list.map(token => token.id === t.id ? { ...token, assignment: next } : token))} /> :
                    <small>{t.grants ? Object.entries(t.grants).map(([ns, links]) => ns + " · " + (links.join(", ") || "all properties")).join(" / ") : "All connectors"}</small>}
                </div>
                <button type="button" className="danger" aria-label={`Revoke ${t.name}`} onClick={() => void revoke(t.id)}>Revoke</button>
              </li>)}
            </ul>
          ) : (
            <p className="muted">No tokens yet. Create one above.</p>
          )}
        </section>
      </details>
    </div>
  );
}
