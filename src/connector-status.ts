import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { snapshotCredentials } from "./creds";
import { HttpStatusError } from "./effects/http";
import { database, operation, type Failure, type Steps } from "./effects/program";
import { publicMessage } from "./effects/worker";
import {
  GOOGLE_CREDENTIAL_KEYS, GoogleTokenError, googleConnectionState, invalidateGoogleTokenCache,
  withGoogleSession, type GoogleAuthSource,
} from "./google";
import { PACKS } from "./packs";
import {
  isActiveStatus, packStatus, packStatuses, type ConnectorPack, type ConnectionStatus, type Env, type PackStatus,
} from "./registry";
import { json, nowSec } from "./util";

function nextStep(statuses: PackStatus[], activeTokens: number) {
  const byId = new Map(statuses.map((s) => [s.pack.id, s.status]));
  const step = (id: string, title: string, body: string, action_target: string) => ({
    id,
    title,
    body,
    action_target,
  });
  if (!isActiveStatus(byId.get("google-search-console") ?? "not_connected"))
    return step("connect_gsc", "Connect Google Search Console", "Connect Google to unlock search performance, sitemaps and URL inspection.", "google-search-console");
  if (!activeTokens)
    return step("mint_token", "Mint an agent token", "Create a token so your AI agent can call the connected tools over MCP.", "tokens");
  if (!isActiveStatus(byId.get("google-analytics") ?? "not_connected"))
    return step("connect_ga4", "Connect Google Analytics 4", "GA4 shares the Google connection and adds traffic and conversion reporting.", "google-analytics");
  if (!isActiveStatus(byId.get("bing-webmaster") ?? "not_connected"))
    return step("connect_bing", "Connect Bing Webmaster Tools", "Add the Bing API key to cover Bing, Copilot and DuckDuckGo search data.", "bing-webmaster");
  return null;
}

const dashboardSummary = operation(function* (env: Env, statuses: PackStatus[]) {
  const since = nowSec() - 7 * 86_400;
  const [tokens, calls, auditRows] = yield* Effect.all([
    Effect.orElseSucceed(database(() => env.DB.prepare(
      "SELECT COUNT(*) AS n FROM agent_tokens WHERE expires_at IS NULL OR expires_at > ?1",
    ).bind(nowSec()).first<{ n: number }>()), () => null),
    Effect.orElseSucceed(database(() => env.DB.prepare(
      "SELECT COUNT(*) AS n FROM mcp_calls WHERE started_at > ?1",
    ).bind(since).first<{ n: number }>()), () => null),
    Effect.orElseSucceed(database(() => env.DB.prepare(
      "SELECT ts, actor, action, detail FROM audit_log ORDER BY id DESC LIMIT 1",
    ).all<Record<string, unknown>>()), () => null),
  ], { concurrency: 3 });
  const activeTokens = Number(tokens?.n ?? 0);
  const toolCalls = Number(calls?.n ?? 0);
  const latestAudit = auditRows?.results?.[0] ?? null;
  const byConnector: Record<string, number | null> = {};
  let discovered = 0;
  let known = false;
  for (const s of statuses) {
    const count = s.status === "connected" ? (s.health?.count ?? null) : null;
    byConnector[s.pack.id] = count;
    if (count !== null) { discovered += count; known = true; }
  }
  return {
    connections_active: statuses.filter((s) => isActiveStatus(s.status)).length,
    connections_total: statuses.length,
    properties_discovered: known ? discovered : null,
    properties_by_connector: byConnector,
    active_agent_tokens: activeTokens,
    tool_calls_last_7d: toolCalls,
    latest_audit: latestAudit,
    recommended_next_step: nextStep(statuses, activeTokens || (env.ACCESS_MCP_AUD ? 1 : 0)),
  };
});

const GOOGLE_NEEDS_SIGN_IN_DETAIL = "Client saved — click Sign in with Google to finish connecting";

interface MappedGoogleError {
  human: string;
  status: ConnectionStatus;
  clearTokens: boolean;
}

function mapGoogleError(error: Failure | undefined, source: GoogleAuthSource | null): MappedGoogleError {
  const token = error instanceof GoogleTokenError ? error : null;
  const status = error instanceof HttpStatusError ? error.status : null;
  if (source === "oauth" && token?.code === "invalid_client") {
    return {
      human: "Google rejected the OAuth client ID or secret. Replace the saved client, then click Sign in with Google again.",
      status: "error",
      clearTokens: false,
    };
  }
  if (source === "oauth" && (status === 401 || token?.code === "invalid_grant")) {
    return {
      human: "Google rejected the stored sign-in token. Click Sign in with Google again to reconnect.",
      status: "needs_sign_in",
      clearTokens: true,
    };
  }
  if (source === "service_account" && token && (token.status === 400 || token.status === 401)) {
    return {
      human: "Google rejected the service account key. Re-upload the JSON key and confirm the service account has access to the property.",
      status: "error",
      clearTokens: false,
    };
  }
  if (status === 403 || status === 429) {
    return { human: status === 403 ? "Check Google permissions and quota." : "Google rate limit reached. Try again later.",
      status: "error", clearTokens: false };
  }
  return {
    human: "Google couldn't complete the test. Try again, or reconnect Google if it keeps failing.",
    status: "error",
    clearTokens: false,
  };
}

export const statusBody = operation(function* (env: Env) {
  const [statuses, googleState] = yield* withGoogleSession(env, Effect.all([
    packStatuses(env, PACKS, { checkHealth: true }), googleConnectionState(env),
  ], { concurrency: 2 }));
  const summary = yield* dashboardSummary(env, statuses);
  return {
    mode: env.MCP_MODE ?? "code",
    bootstrap_open: false,
    managed_oauth: Boolean(env.ACCESS_MCP_AUD && env.ACCESS_TEAM_DOMAIN),
    agent_oauth: Boolean(env.OAUTH_KV),
    summary,
    dashboard: summary,
    connectors: statuses.map((s) => {
      const isGoogle = s.pack.connectionId === "google";
      let status: ConnectionStatus = s.status;
      let statusDetail = s.statusDetail;
      let configured = s.configured;
      let health = s.health;
      if (isGoogle && googleState.needs_sign_in) {
        status = "needs_sign_in";
        statusDetail = GOOGLE_NEEDS_SIGN_IN_DETAIL;
        configured = true;
        health = null;
      } else if (isGoogle && status === "error" && health) {
        const mapped = mapGoogleError(s.failure, googleState.active_method);
        statusDetail = mapped.human;
        health = { ...health, detail: mapped.human, secondary: health.detail };
      }
      return {
        id: s.pack.id,
        name: s.pack.name,
        namespace: s.pack.namespace,
        auth_type: s.pack.authType,
        auth_label: s.pack.authLabel,
        provider: s.pack.provider,
        connection_id: s.pack.connectionId,
        setup_kind: s.pack.setupKind,
        access: s.pack.access,
        description: s.pack.blurb,
        blurb: s.pack.blurb,
        examples: s.pack.examples,
        recommendation: s.pack.recommendation,
        status,
        status_detail: statusDetail,
        credentials_present: s.credentialsPresent,
        configured,
        advertise: s.advertise,
        has_access: s.hasAccess,
        health,
        checked: s.checked,
        setup_fields: s.pack.setupFields,
        tools: s.pack.tools.filter((t) => !t.requiresCredential || s.credentialsPresent).map((t) => t.name),
        ...(isGoogle ? { google_connection: googleState } : {}),
      };
    }),
  };
});

const googleTestFailure = operation(function* (env: Env, source: GoogleAuthSource | null, raw: string, error?: Failure) {
  const mapped = mapGoogleError(error, source);
  if (mapped.clearTokens) {
    // A slow rejection must never disconnect a sign-in completed during this check.
    const tokens = env.credentialSnapshot?.get("cred:google_oauth_tokens");
    const client = env.credentialSnapshot?.get("cred:google_oauth_client");
    const removed = tokens && client && (yield* database(() => env.DB.prepare(
      "DELETE FROM settings WHERE key=?1 AND value=?2 AND EXISTS (SELECT 1 FROM settings WHERE key=?3 AND value=?4)",
    ).bind("cred:google_oauth_tokens", tokens, "cred:google_oauth_client", client).run()));
    if (!removed || !removed.meta.changes) {
      const detail = "The Google connection changed. Test the current sign-in again.";
      return json({ ok: false, detail, status: "configured", status_detail: detail });
    }
    invalidateGoogleTokenCache();
  }
  return json({
    ok: false, detail: mapped.human, detail_secondary: raw, status: mapped.status, status_detail: mapped.human,
    health: { ok: false, detail: mapped.human, secondary: raw },
  });
});

const checkConnection = operation(function* (env: Env, pack: ConnectorPack): Steps<Response> {
  const google = pack.connectionId === "google" ? yield* googleConnectionState(env) : null;
  if (google?.needs_sign_in) {
    return json({
      ok: false, detail: GOOGLE_NEEDS_SIGN_IN_DETAIL, status: "needs_sign_in",
      status_detail: GOOGLE_NEEDS_SIGN_IN_DETAIL, needs_sign_in: true,
    });
  }
  const base = yield* packStatus(env, pack);
  if (base.status === "not_connected") return json({ ok: false, detail: "Not configured yet.", status: base.status });
  const check = yield* Effect.result(pack.health(env));
  if (Result.isFailure(check)) {
    const detail = publicMessage(check.failure, "The provider could not be reached. Try again.");
    if (google) return yield* googleTestFailure(env, google.active_method, detail, check.failure);
    return json({ ok: false, detail, status: "error", status_detail: detail });
  }
  const health = check.success;
  if (google && !health.ok) return yield* googleTestFailure(env, google.active_method, health.detail);
  const status: ConnectionStatus = !health.ok ? "error" : base.credentialsPresent ? "connected" : "available";
  return json({ ...health, status, status_detail: health.detail, health });
});

export const testConnector = operation(function* (env: Env, id: string) {
  const pack = PACKS.find(p => p.id === id);
  if (!pack) return json({ error: "Unknown connector." }, 404);
  if (pack.connectionId !== "google") return yield* checkConnection(env, pack);
  const scoped = yield* snapshotCredentials(env, GOOGLE_CREDENTIAL_KEYS);
  return yield* withGoogleSession(scoped, checkConnection(scoped, pack));
});
