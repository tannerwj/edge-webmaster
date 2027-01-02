export type ConnectorStatus = "not_connected" | "available" | "configured" | "connected" | "error" | "needs_sign_in";

export interface GoogleConnection {
  oauth_client_saved: boolean;
  oauth_client_id_masked: string | null;
  oauth_signed_in: boolean;
  oauth_needs_sign_in: boolean;
  service_account_saved: boolean;
  service_account_email: string | null;
  needs_sign_in: boolean;
  active_method: "oauth" | "service_account" | null;
}
export type ThemePref = "light" | "dark" | "system";

export interface Me {
  email: string | null;
  identity: "access" | "setup-token" | "open";
  preferences: { theme: ThemePref };
}

export interface SetupField {
  key: string;
  label: string;
  type: string;
  help?: string;
}

export interface Connector {
  id: string;
  name: string;
  namespace: string;
  auth_type: string;
  auth_label: string;
  provider: string;
  connection_id: string;
  setup_kind: string;
  access: string;
  description: string;
  examples: string[];
  recommendation: string;
  status: ConnectorStatus;
  status_detail: string;
  credentials_present: boolean;
  configured: boolean;
  health: { items?: string[]; propertyIds?: string[]; ok: boolean; detail: string; count?: number | null } | null;
  google_connection?: GoogleConnection | null;
  setup_fields: SetupField[];
  tools: string[];
}

export interface AuditEntry {
  ts: number;
  actor: string;
  action: string;
  detail: string;
}

export interface NextStep {
  id: string;
  title: string;
  body: string;
  action_target: string;
}

export interface StatusBody {
  mode: string;
  agent_oauth?: boolean;
  bootstrap_open: boolean;
  summary: {
    connections_active: number;
    connections_total: number;
    properties_discovered: number | null;
    properties_by_connector: Record<string, number | null>;
    active_agent_tokens: number;
    tool_calls_last_7d: number;
    latest_audit: AuditEntry | null;
    recommended_next_step: NextStep | null;
  };
  connectors: Connector[];
}

export interface WebsitePermission {
  scope: string;
  grants: Record<string, string[]>;
  onboarding?: import("../../src/sites/model").Onboarding;
  submissions?: import("../../src/sites/model").SubmissionAccess;
}
export type WebsiteAssignment = { label?: string; version: number; websites: WebsitePermission[] };

export interface AgentToken {
  assignment?: WebsiteAssignment;
  onboarding?: import("../../src/sites/model").Onboarding;
  submissions?: import("../../src/sites/model").SubmissionAccess;
  mode?: "direct" | "review" | "site";
  expires_at?: number | null;
  id: string;
  name: string;
  scope: string;
  created_at: number;
  last_used_at?: number | null;
  grants?: Record<string, string[]> | null;
}

export interface Metrics {
  window_days: number;
  tools: { tool_name: string; calls: number; ok: number }[];
  audit: AuditEntry[];
}

export async function api<T>(path: string, opts: RequestInit = {}): Promise<{ res: Response; data: T }> {
  let res: Response;
  try {
    res = await fetch(path, { headers: { "content-type": "application/json" }, ...opts });
  } catch {
    res = Response.json({ error: "Could not reach the Worker. Check your connection and retry." }, { status: 503 });
  }
  let data: unknown;
  try { data = await res.json(); }
  catch {
    res = Response.json({ error: "The Worker returned an unreadable response. Refresh and sign in again." }, { status: 502 });
    data = await res.json();
  }
  return { res, data: data as T };
}

export function fmtDate(ts: number): string {
  const ms = ts < 1e11 ? ts * 1000 : ts;
  return new Date(ms).toLocaleString();
}

export function errText(data: unknown, fallback: string): string {
  if (data && typeof data === "object" && "error" in data) {
    const e = (data as { error?: unknown }).error;
    if (typeof e === "string" && e) return e;
  }
  return fallback;
}

/** Email-shaped substring in a status/health string, if the backend included one. */
export function emailIn(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  return m ? m[0] : null;
}
