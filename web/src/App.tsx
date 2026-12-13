import { Sites } from "./sites/Sites";
import { Feedback } from "./views/Feedback";
import { WorkspaceMark, NavIcon } from "./components/WorkspaceMark";
import { Reports } from "./views/Reports";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errText, type Me, type StatusBody, type ThemePref } from "./api";
import { ProfileMenu } from "./components/ProfileMenu";
import { Link, navigate, usePath } from "./components/nav";
import { Activity } from "./views/Activity";
import { ConnectionsOverview, ConnectorPage } from "./views/Connections";
import { Dashboard } from "./views/Dashboard";
import { Tokens } from "./views/Tokens";

function resolveTheme(pref: ThemePref): "light" | "dark" {
  if (pref === "light" || pref === "dark") return pref;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function storedTheme(): ThemePref {
  const saved = localStorage.getItem("ew-theme");
  return saved === "light" || saved === "dark" || saved === "system" ? saved : "system";
}

function NotFound() {
  return (
    <div className="card">
      <h3>Page not found</h3>
      <p className="muted">That address doesn't match a page here.</p>
      <p><Link href="/">Back to the dashboard</Link></p>
    </div>
  );
}

export function App() {
  const path = usePath();
  const [status, setStatus] = useState<StatusBody | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [needsGate, setNeedsGate] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [theme, setThemeState] = useState<ThemePref>(() => storedTheme());
  const [menuOpen, setMenuOpen] = useState(false);

  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const desktop = window.matchMedia("(min-width: 761px)");
    const closeOnResize = () => { if (desktop.matches) setMenuOpen(false); };
    desktop.addEventListener("change", closeOnResize);
    return () => desktop.removeEventListener("change", closeOnResize);
  }, [menuOpen]);

  // Apply theme live; "system" follows the OS and updates on change.
  useEffect(() => {
    const apply = () => {
      document.documentElement.dataset.theme = resolveTheme(theme);
    };
    apply();
    if (theme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);

  const setTheme = useCallback((t: ThemePref) => {
    setThemeState(t);
    localStorage.setItem("ew-theme", t);
    void api("/api/preferences", { method: "PUT", body: JSON.stringify({ theme: t }) }).catch(() => undefined);
  }, []);

  const loadStatus = useCallback(async () => {
    const { res, data } = await api<StatusBody & { error?: string }>("/api/status");
    if (res.status === 401) {
      setNeedsGate(true);
      setStatus(null);
      return;
    }
    if (!res.ok) {
      setLoadError(errText(data, "Failed to load status."));
      return;
    }
    setNeedsGate(false);
    setLoadError(null);
    setStatus(data);
  }, []);

  const loadMe = useCallback(async () => {
    const { res, data } = await api<Me>("/api/me");
    if (!res.ok) return;
    setMe(data);
    const serverTheme = data.preferences?.theme;
    if (serverTheme === "light" || serverTheme === "dark" || serverTheme === "system") {
      setThemeState(serverTheme);
      localStorage.setItem("ew-theme", serverTheme);
    }
  }, []);

  useEffect(() => {
    // Google OAuth returns to "/?connected=google" — land on the GSC page instead.
    const params = new URLSearchParams(location.search);
    if (params.get("connected") && location.pathname === "/") {
      navigate("/connections/google-search-console?connected=google");
    }
    void loadStatus().catch(() => setLoadError("Could not reach the Worker. Check your connection and retry."));
    void loadMe();
  }, [loadStatus, loadMe]);

  useEffect(() => {
    setMenuOpen(false);
  }, [path]);

  if (needsGate) return <Gate onUnlock={() => { void loadStatus(); void loadMe(); }} />;
  if (loadError)
    return (
      <main className="gate-wrap">
        <div className="card">
          <h3>Something went wrong</h3>
          <p className="muted">{loadError}</p>
          <button type="button" onClick={() => void loadStatus()}>Retry</button>
        </div>
      </main>
    );
  if (!status)
    return (
      <main className="gate-wrap">
        <p className="muted">Loading…</p>
      </main>
    );

  const connectorMatch = path.match(/^\/connections\/([a-z0-9-]+)$/);
  const connector = connectorMatch ? status.connectors.find((c) => c.id === connectorMatch[1]) : undefined;

  let view: React.ReactNode;
  if (path === "/") view = <Dashboard status={status} />;
  else if (path === "/sites" || path.startsWith("/sites/")) view = <Sites path={path} connectors={status.connectors} />;
  else if (path === "/reports") view = <Reports connectors={status.connectors} />;
  else if (path === "/connections") view = <ConnectionsOverview status={status} />;
  else if (connectorMatch && connector) view = <ConnectorPage key={connector.id} connector={connector} all={status.connectors} refresh={loadStatus} />;
  else if (path === "/tokens") view = <Tokens connectors={status.connectors} agentOAuth={Boolean(status.agent_oauth)} />;
  else if (path === "/feedback") view = <Feedback />;
  else if (path === "/activity") view = <Activity />;
  else view = <NotFound />;

  const navLink = (href: string, label: string, active: boolean) => (
    <Link key={href} href={href} onClick={() => setMenuOpen(false)} aria-current={active ? "page" : undefined} className={active ? "nav-link nav-active" : "nav-link"}><NavIcon href={href} />{label}</Link>
  );

  return (
    <div className="layout">
      <div className="mobile-bar">
        <Link href="/" onClick={() => setMenuOpen(false)} className="brand"><WorkspaceMark />Edge Webmaster</Link>
        <button ref={menuButton} type="button" className="ghost" aria-controls="workspace-navigation" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
          {menuOpen ? "Close" : "Menu"}
        </button>
      </div>
      <aside onKeyDown={e => {
        if (e.key === "Escape" && menuOpen && !e.defaultPrevented) {
          setMenuOpen(false);
          menuButton.current?.focus();
        }
      }} id="workspace-navigation" className={menuOpen ? "sidebar sidebar-open" : "sidebar"}>
        <Link href="/" className="brand sidebar-brand"><WorkspaceMark />Edge Webmaster</Link>
        <nav className="nav" aria-label="Workspace">
          {navLink("/", "Dashboard", path === "/")}
          {navLink("/sites", "Sites", path.startsWith("/sites"))}
          {navLink("/reports", "Site reports", path === "/reports")}
          {navLink("/connections", "Connections", path.startsWith("/connections"))}
          {navLink("/tokens", "Agent access", path === "/tokens")}
          {navLink("/activity", "Activity", path === "/activity")}
        </nav>
        <div className="sidebar-account">
          <span className="workspace-host">{location.hostname}</span>
          <ProfileMenu me={me} theme={theme} setTheme={setTheme} />
        </div>
      </aside>
      <main className="main" inert={menuOpen}>
        {view}
      </main>
    </div>
  );
}

function Gate({ onUnlock }: { onUnlock: () => void }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);

  const unlock = async () => {
    const { res, data } = await api<{ error?: string }>("/api/login", {
      method: "POST",
      body: JSON.stringify({ token }),
    });
    if (res.ok) onUnlock();
    else setError(errText(data, "Failed."));
  };

  return (
    <main className="gate-wrap login">
      <div className="brand"><WorkspaceMark />Edge Webmaster</div>
      <div className="card">
        <h1>Open your workspace</h1>
        <p className="small muted">
          Enter the setup token from your Cloudflare deployment to manage connections and run site reports.
        </p>
        <label htmlFor="gate-token">Setup token</label>
        <input
          id="gate-token"
          type="password"
          autoComplete="off"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void unlock();
          }}
        />
        <div className="row">
          <button type="button" onClick={() => void unlock()}>Unlock setup</button>
        </div>
        {error && <div className="result result-bad">{error}</div>}
      </div>
    </main>
  );
}
