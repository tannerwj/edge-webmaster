import * as Result from "effect/Result";
import { publicMessage } from "./effects/worker";
import { statusBody, testConnector } from "./connector-status";
import { BodyTooLarge } from "./effects/http";
import { readObject } from "./read-json";
import * as Effect from "effect/Effect";
import { operation, database, program, type Steps } from "./effects/program";
import { submitFeedback } from "./feedback";
import { configureIndexNow, disconnectIndexNow, submitIndexNow } from "./packs/indexnow";
import { liveToolsFor } from "./runtime";
import { workspaceRequest } from "./sites/api";
import { analyticsChoices } from "./agent-accounts";
import { connectionPlan, editWebsites } from "./agent-websites";
import { deleteCredential, getCredential, putCredential } from "./creds";
import {
  exchangeGoogleCode,
  googleAuthUrl,
  googleRedirectUri,
  invalidateGoogleTokenCache,
  maskGoogleClientId,
  type GoogleOAuthClient,
  type GoogleOAuthTokens,
} from "./google";
import { PACKS } from "./packs";
import { type Identity, getTheme, isTheme, resolveIdentity, sessionCookieValue, setTheme } from "./prefs";
import type { Env } from "./registry";
import { audit, createAgentToken, listAgentTokens, revokeAgentToken, tokenStillActive } from "./store";
import { json, isRecord, nowSec, OpError, randomToken, str, timingSafeEqual } from "./util";

const saveGoogleOAuthClient = operation(function* (env: Env, body: Record<string, unknown>): Steps<Response | null> {
  const reqClientId = str(body.client_id).trim();
  const reqClientSecret = str(body.client_secret).trim();
  if (!reqClientId && !reqClientSecret) return null;
  const stored = yield* getCredential<GoogleOAuthClient>(env, "google_oauth_client");
  const merged: GoogleOAuthClient = {
    client_id: reqClientId || (stored?.client_id ?? "").trim(),
    client_secret: reqClientSecret || stored?.client_secret || "",
  };
  if (!merged.client_id || !merged.client_secret) {
    return json({ error: "Provide both the Google OAuth client ID and client secret." }, 400);
  }
  if (stored?.client_id && stored.client_id !== merged.client_id) {
    yield* deleteCredential(env, "google_oauth_tokens");
  }
  yield* putCredential(env, "google_oauth_client", merged);
  invalidateGoogleTokenCache();
  const tokens = yield* getCredential<GoogleOAuthTokens>(env, "google_oauth_tokens");
  return json({
    ok: true,
    saved: "oauth_client",
    client_id_masked: maskGoogleClientId(merged.client_id),
    needs_sign_in: !tokens?.refresh_token,
  });
});

const saveGoogleServiceAccount = operation(function* (env: Env, body: Record<string, unknown>): Steps<Response | null> {
  if (!str(body.service_account_json)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(str(body.service_account_json));
  } catch {
    return json({ error: "Service account JSON did not parse." }, 400);
  }
  if (!isRecord(parsed) || !str(parsed.client_email) || !str(parsed.private_key)) {
    return json({ error: "Service account JSON needs client_email and private_key." }, 400);
  }
  yield* putCredential(env, "google_service_account", {
    client_email: str(parsed.client_email),
    private_key: str(parsed.private_key),
  });
  invalidateGoogleTokenCache();
  return json({ ok: true, saved: "service_account", service_account_email: str(parsed.client_email) });
});

const configureGoogleConnector = operation(function* (env: Env, body: Record<string, unknown>): Steps<Response> {
  const saved = (yield* saveGoogleOAuthClient(env, body)) ?? (yield* saveGoogleServiceAccount(env, body));
  return saved ?? json({ error: "Provide client_id + client_secret, or service_account_json." }, 400);
});

const configureConnector = operation(function* (env: Env, id: string, body: Record<string, unknown>): Steps<Response> {
  if (id === "microsoft-clarity") return json({ error: "Configure Clarity per website." }, 400);
  if (id === "google-search-console" || id === "google-analytics") {
    return yield* configureGoogleConnector(env, body);
  }
  const pack = PACKS.find((candidate) => candidate.id === id);
  if (!pack) return json({ error: "Unknown connector." }, 404);
  const key = str(body.api_key).trim();
  if (!key) return json({ error: "Enter an API key before saving." }, 400);
  yield* putCredential(env, pack.connectionId, { api_key: key });
  return json({ ok: true, saved: "api_key" });
});

const disconnectConnector = operation(function* (env: Env, id: string): Steps<Response> {
  if (id === "microsoft-clarity") return json({ error: "Manage Clarity per website." }, 400);
  if (id === "google-search-console" || id === "google-analytics") {
    yield* deleteCredential(env, "google_oauth_tokens");
    yield* deleteCredential(env, "google_service_account");
    yield* deleteCredential(env, "google_oauth_client");
    invalidateGoogleTokenCache();
  } else if (id === "indexnow") {
    yield* disconnectIndexNow(env);
  } else {
    const pack = PACKS.find(candidate => candidate.id === id);
    if (!pack) return json({ error: "Unknown connector." }, 404);
    yield* deleteCredential(env, pack.connectionId);
  }
  return json({ ok: true });
});

export function handleApi(req: Request, env: Env, ctx: ExecutionContext, path: string) {
  return Effect.catchIf(routeApi(req, env, ctx, path), error => error instanceof OpError,
    error => Effect.succeed(json({ error: error.message }, error instanceof BodyTooLarge ? 413 : 400)));
}

const routeApi = operation(function* (req: Request, env: Env, ctx: ExecutionContext, path: string): Steps<Response> {
  const url = new URL(req.url);
  if (path === "/api/login" && req.method === "POST") return yield* login(req, env);
  const identity = yield* resolveIdentity(req, env);
  if (!identity) return json({ error: "Sign in with Access or your setup token." }, 401);
  if (path.startsWith("/api/workspace/")) return yield* workspaceRequest(req, env, ctx, identity.key);
  if (path === "/api/feedback") return yield* handleFeedback(req, env, identity.key);
  if (path === "/api/me" && req.method === "GET") {
    const theme = yield* getTheme(env, identity.key);
    return json({ email: identity.email, identity: identity.identity, preferences: { theme } });
  }
  if (path === "/api/preferences" && req.method === "PUT") return yield* updatePreferences(req, env, identity);
  return yield* routeAdmin(req, env, ctx, path, url);
});

const login = operation(function* (req: Request, env: Env): Steps<Response> {
  const body = yield* readObject(req);
  if (!env.SETUP_TOKEN || !timingSafeEqual(str(body.token), env.SETUP_TOKEN)) {
    return json({ error: "That setup token did not match." }, 401);
  }
  const value = yield* sessionCookieValue(env);
  return json({ ok: true }, 200, {
    "set-cookie": `ew_setup=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=86400`,
  });
});

const routeAdmin = operation(function* (req: Request, env: Env, ctx: ExecutionContext, path: string, url: URL): Steps<Response> {
  if ((path === "/api/status" || path === "/api/dashboard") && req.method === "GET") return json(yield* statusBody(env));
  if (path === "/api/logout" && req.method === "POST") return logout();
  if (path.startsWith("/api/reports/") && req.method === "POST") return yield* runReport(req, env, path.slice("/api/reports/".length));
  const google = yield* routeGoogleAdmin(req, env, ctx, path, url);
  if (google) return google;
  if (path === "/api/metrics" && req.method === "GET") return json(yield* metrics(env));
  const connector = yield* routeConnectors(req, env, ctx, path);
  if (connector) return connector;
  const tokens = yield* routeTokens(req, env, ctx, path);
  if (tokens) return tokens;
  return json({ error: "Not found." }, 404);
});

const runReport = operation(function* (req: Request, env: Env, name: string): Steps<Response> {
  const tools = yield* liveToolsFor(env);
  const tool = tools.find((t) => t.name === name && !t.write);
  if (!tool) return json({ error: "Connect this provider to run its reports." }, 404);
  const args = yield* readObject(req);
  return yield* Effect.match(tool.handler({ env, tokenId: "dashboard", scope: "read" }, args), {
    onSuccess: result => json({ result }),
    onFailure: error => json({ error: publicMessage(error, "The report could not be completed. Test the connection and try again.") }, 400),
  });
});

const routeGoogleAdmin = operation(function* (req: Request, env: Env, ctx: ExecutionContext, path: string, url: URL): Steps<Response | null> {
  if (path === "/api/google/analytics-accounts" && req.method === "GET") return json(yield* analyticsChoices(env), 200, { "cache-control": "no-store" });
  if (path === "/api/google/oauth-url" && req.method === "GET") return url.searchParams.has("preview") ? json({ redirect_uri: googleRedirectUri(env, url.origin) }) : yield* oauthUrl(env, url);
  if (path === "/api/google/oauth-client" && req.method === "DELETE") {
    yield* deleteCredential(env, "google_oauth_client");
    yield* deleteCredential(env, "google_oauth_tokens");
    invalidateGoogleTokenCache();
    if (ctx) yield* audit(ctx, env, "setup-ui", "google.oauth_client.clear", "google");
    return json({ ok: true });
  }
  if (path === "/api/google/service-account" && req.method === "DELETE") {
    yield* deleteCredential(env, "google_service_account");
    invalidateGoogleTokenCache();
    if (ctx) yield* audit(ctx, env, "setup-ui", "google.service_account.clear", "google");
    return json({ ok: true });
  }
  return null;
});

const updatePreferences = operation(function* (req: Request, env: Env, identity: Identity): Steps<Response> {
  const body = yield* readObject(req);
  const theme = body.theme;
  if (!isTheme(theme)) return json({ error: "theme must be one of: light, dark, system." }, 400);
  yield* setTheme(env, identity.key, theme);
  return json({ ok: true, preferences: { theme } });
});

function logout(): Response {
  return json({ ok: true }, 200, {
    "set-cookie": "ew_setup=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
  });
}

export const handleSetupAgentDoc = operation(function* (req: Request, env: Env): Steps<Response> {
  if (!(yield* resolveIdentity(req, env))) {
    return new Response("Setup access required. Sign in through Cloudflare Access or enter the setup token.", {
      status: 401,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  const origin = (env.PUBLIC_URL ?? new URL(req.url).origin).replace(/\/$/, "");
  return new Response(new URL(req.url).searchParams.get("auth") !== "token" && env.ACCESS_MCP_AUD && env.ACCESS_TEAM_DOMAIN
    ? `# Connect your agent

Add ${origin}/mcp as a remote HTTP MCP server. Sign in with Cloudflare Access when prompted. Use search_tools to discover available operations and execute to run a report. Access sign-ins have read access to all connected properties.
`
    : setupAgentDoc(origin), {
    headers: { "content-type": "text/markdown; charset=utf-8" },
  });
});

function setupAgentDoc(origin: string): string {
  return `# Edge Webmaster agent setup

Add a remote HTTP MCP server at ${origin}/mcp.
Set the Authorization header from the token created in Agent access:

    Authorization: Bearer <YOUR_TOKEN>

Use search_tools to find operations available to your token. Each tool description lists any property restrictions.
Use execute to run a JavaScript report with the available provider proxies.
For example, ask your agent to review search performance for your property over the last 28 days.
A read token can run reports. A write token can also submit a sitemap if the selected property and upstream account permit it.
If sign-in fails, check the token or create a replacement at ${origin}/tokens.
`;
}

const oauthUrl = operation(function* (env: Env, url: URL): Steps<Response> {
  const state = randomToken("st_");
  return yield* Effect.catch(program(function* () {
    const authorizationUrl = yield* googleAuthUrl(env, url.origin, state);
    const now = nowSec();
    yield* database(() => env.DB.batch([
      env.DB.prepare("DELETE FROM settings WHERE key GLOB 'oauth_state:*' AND updated_at < ?1").bind(now - 900),
      env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)").bind(`oauth_state:${state}`, state, now),
    ]));
    return json({ url: authorizationUrl, redirect_uri: googleRedirectUri(env, url.origin) });
  }), e => Effect.succeed(json({ error: publicMessage(e, "Could not start Google sign-in.") }, 400)));
});

const routeConnectors = operation(function* (req: Request, env: Env, ctx: ExecutionContext, path: string): Steps<Response | null> {
  if (req.method === "POST" && ["/api/connectors/indexnow/configure", "/api/connectors/indexnow/submit"].includes(path)) {
    const submit = path.endsWith("/submit");
    const body = yield* readObject(req, submit ? 24 * 1024 * 1024 : undefined);
    return yield* Effect.catch(program(function* () {
      const result = yield* (submit ? submitIndexNow : configureIndexNow)(env, body);
      yield* audit(ctx, env, "setup-ui", submit ? "indexnow.submit" : "connector.configure", "indexnow");
      return json(result);
    }), error => Effect.succeed(json({ error: publicMessage(error, "IndexNow request failed. Try again.") }, 400)));
  }
  const action = path.match(/^\/api\/connectors\/([a-z-]+)\/(configure|test)$/);
  if (action && req.method === "POST") {
    if (action[2] === "test") return yield* testConnector(env, action[1] ?? "");
    const body = yield* readObject(req);
    const res = yield* configureConnector(env, action[1] ?? "", body);
    if (res.ok) yield* audit(ctx, env, "setup-ui", "connector.configure", action[1] ?? "");
    return res;
  }
  const disconnect = path.match(/^\/api\/connectors\/([a-z-]+)$/);
  if (disconnect && req.method === "DELETE") {
    const res = yield* disconnectConnector(env, disconnect[1] ?? "");
    if (res.ok) yield* audit(ctx, env, "setup-ui", "connector.disconnect", disconnect[1] ?? "");
    return res;
  }
  return null;
});

function tokenLifetime(value: unknown) {
  const days = value ?? 90;
  if (typeof days === "number" && Number.isInteger(days) && days >= 1 && days <= 365) return nowSec() + days * 86_400;
  return null;
}

const routeTokens = operation(function* (req: Request, env: Env, ctx: ExecutionContext, path: string): Steps<Response | null> {
  if (req.method === "GET" && path === "/api/tokens") return json({ tokens: yield* listAgentTokens(env) });
  if (path === "/api/tokens" && req.method === "POST") {
    const body = yield* readObject(req);
    const name = str(body.name).trim() || "agent";
    if (name.length > 100) return json({ error: "Use a token name up to 100 characters." }, 400);
    const plan = yield* connectionPlan(env, body);
    const expiresAt = tokenLifetime(body.expires_in_days);
    if (expiresAt === null) return json({ error: "Token lifetime must be between 1 and 365 days." }, 400);
    const created = yield* createAgentToken(env, name, plan, expiresAt);
    yield* audit(ctx, env, "setup-ui", "token.create", `${name}:${plan.primary.scope}:${plan.primary.mode}`);
    return json({ token: created.token, record: created.record });
  }
  const match = path.match(/^\/api\/tokens\/([A-Za-z0-9_-]+)$/);
  if (match && req.method === "PATCH") {
    const active = yield* tokenStillActive(env, match[1]!);
    if (!active) return json({ error: "This token has expired or was revoked." }, 404);
    const updated = yield* editWebsites(env, active.id, active, yield* readObject(req));
    return json(updated);
  }
  if (match && req.method === "DELETE") {
    yield* revokeAgentToken(env, match[1] ?? "");
    yield* audit(ctx, env, "setup-ui", "token.revoke", match[1] ?? "");
    return json({ ok: true });
  }
  return null;
});

const metrics = operation(function* (env: Env): Steps<Record<string, unknown>> {
  const since = nowSec() - 7 * 86_400;
  const byTool = yield* database(() => env.DB.prepare(
    "SELECT tool_name, COUNT(*) AS calls, SUM(success) AS ok FROM mcp_calls WHERE started_at > ?1 GROUP BY tool_name ORDER BY calls DESC",
  )
    .bind(since)
    .all<Record<string, unknown>>());
  const recentAudit = yield* database(() => env.DB.prepare(
    "SELECT ts, actor, action, detail FROM audit_log ORDER BY id DESC LIMIT 20",
  ).all<Record<string, unknown>>());
  return { window_days: 7, tools: byTool.results ?? [], audit: recentAudit.results ?? [] };
});

const handleFeedback = operation(function* (req: Request, env: Env, actor: string): Steps<Response> {
  if (req.method === "GET") {
    const rows = yield* database(() => env.DB.prepare("SELECT id,ts,role,message,type,title,status,details FROM feedback ORDER BY id DESC LIMIT 100").all());
    return json({ reports: rows.results });
  }
  const body = yield* readObject(req);
  if (req.method === "PATCH" && Number.isSafeInteger(body.id) &&
      ["acknowledged", "planned", "finished", "declined"].includes(str(body.status))) {
    const result = yield* database(() => env.DB.prepare("UPDATE feedback SET status=?1 WHERE id=?2").bind(body.status, body.id).run());
    return result.meta.changes ? json({ ok: true }) : json({ error: "Report not found." }, 404);
  }
  if (req.method !== "POST") return json({ error: "Unsupported feedback request." }, 405);
  return json(yield* submitFeedback(env, actor, body));
});

export const handleGoogleCallback = operation(function* (req: Request, env: Env): Steps<Response> {
  const url = new URL(req.url);
  const code = url.searchParams.get("code") ?? "";
  const state = url.searchParams.get("state") ?? "";
  const claimed = yield* database(() => env.DB.prepare(
    "DELETE FROM settings WHERE key IN (?1, 'oauth_state') AND value = ?2 AND updated_at >= ?3 RETURNING key",
  ).bind(`oauth_state:${state}`, state, nowSec() - 900).first());
  if (!claimed) {
    return new Response("OAuth state mismatch or expired. Return to setup and try again.", { status: 400 });
  }
  const exchange = yield* Effect.result(exchangeGoogleCode(env, url.origin, code));
  if (Result.isFailure(exchange)) return new Response("Google sign-in failed: " + publicMessage(exchange.failure, "unknown error"), { status: 400 });
  return new Response(null, {
    status: 302,
    headers: { location: "/connections/google-search-console?connected=google" },
  });
});
