import * as Effect from "effect/Effect";
import { runRequest } from "./effects/worker";
import { operation, database, platform, bodyIO, BindingError } from "./effects/program";
import { AuthorizationError, type OAuthAuthorizationServer, OAuthResourceServer, type OAuthHelpers, type GrantSummary } from "@cloudflare/workers-oauth-provider";
import { agentServer, locateGrant } from "./oauth-server";
import { consentPage, consentChoices, consentSettings, escape } from "./agent-consent";
import { handleMcp } from "./mcp";
import { resolveIdentity } from "./prefs";
import type { Env } from "./registry";
import { isRecord, json, OpError, randomToken, str } from "./util";
import { storedPermission } from "./policy";
import { assignmentStatements, assignments, connectionPlan, editWebsites } from "./agent-websites";
import { connectionCode, connectionLabel, recentActivity, workspaceLabel } from "./agent-activity";
import { readObject } from "./read-json";

const endpoint = "/mcp";
const legacyEndpoint = "/mcp/connect";
const protectedResource = "/.well-known/oauth-protected-resource";
const authorize = "/agent-oauth/authorize";

const authorizeAgent = operation(function* (req: Request, api: OAuthHelpers, userId: string, env: Env) {
  if (req.method === "GET") {
    const request = yield* platform(() => api.parseAuthRequest(req));
    const client = yield* platform(() => api.describeConsent(request));
    const transaction = yield* platform(() => api.beginConsent(request));
    return consentPage(`<h1>Connect ${escape(client.clientName)}</h1>
      <p>After connecting, you’ll return to <strong>${escape(client.redirectHost)}</strong>.</p>
      <form method="post" action="${authorize}"><input type="hidden" name="handle" value="${escape(transaction.handle)}">
      <label for="label">Connection label (optional)</label>
      <input id="label" name="label" type="text" maxlength="80" placeholder="e.g. Muse editorial" autocomplete="off">
      ${yield* consentChoices(env, request.scope.length > 0 && !request.scope.includes("write"))}
      <div class="actions"><button name="decision" value="approve">Allow access</button><button name="decision" value="deny" formnovalidate>Cancel</button></div></form>`, transaction.headers);
  }
  return yield* submitConsent(req, api, userId, env);
});

const submitConsent = operation(function* (req: Request, api: OAuthHelpers, userId: string, env: Env) {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const form = yield* bodyIO(() => req.formData());
  const handle = str(form.get("handle"));
  if (form.get("decision") === "deny") {
    const denied = yield* platform(() => api.denyConsent(req, handle));
    return new Response(null, { status: 303, headers: denied.headers });
  }
  const settings = consentSettings(form);
  const scope = settings.scope;
  if (form.get("decision") !== "approve" || (scope !== "read" && scope !== "write")) {
    return consentPage("<h1>Choose a permission</h1><p>Go back and choose Read only or Read and write.</p>", undefined, 400);
  }
  const label = connectionLabel(form.get("label") ?? "");
  const plan = yield* connectionPlan(env, settings);
  const permission = plan.primary;
  const actor = randomToken("oauth:");
  const { request, headers } = yield* platform(() => api.approveConsent(req, handle, { scope: [scope] }));
  const client = yield* platform(() => api.describeConsent(request));
  const name = client.clientName.slice(0, 100);
  const updates = assignmentStatements(env, actor, plan, label && permission.mode === "site" ? 0 : undefined, label);
  if (label && permission.mode !== "site") updates.push(workspaceLabel(env, actor, label));
  if (updates.length) yield* database(() => env.DB.batch(updates));
  const { redirectTo } = yield* platform(() => api.completeAuthorization({
    request, userId, scope: [scope],
    metadata: { name, actor, redirectHost: client.redirectHost, mode: permission.mode, grants: permission.grants ?? undefined, onboarding: permission.onboarding, submissions: permission.submissions },
    props: { id: actor, name, ...storedPermission(permission) },
  }));
  headers.set("location", redirectTo);
  return new Response(null, { status: 303, headers });
});

const listConnections = operation(function* (req: Request, api: OAuthHelpers, userId: string, env: Env) {
  const cursor = new URL(req.url).searchParams.get("cursor") ?? undefined;
  const page = yield* platform(() => api.listUserGrants(userId, { cursor, limit: 100 }));
  const actor = (metadata: unknown) => isRecord(metadata) ? str(metadata.actor) : "";
  const actors = page.items.map(g => actor(g.metadata));
  const [updates, activity] = yield* Effect.all([assignments(env, actors), recentActivity(env, actors)], { concurrency: 2 });
  const items = page.items.map(({ id, clientId, createdAt, expiresAt, scope, metadata }) => {
    const key = actor(metadata);
    const { name, redirectHost, mode, grants, onboarding, submissions } = metadata;
    return { id, clientId, createdAt, expiresAt, scope, metadata: { name, redirectHost, mode, grants, onboarding, submissions },
      assignment: updates.get(key), ...activity.get(key) };
  });
  return json({ cursor: page.cursor, items: items.filter(g => g.assignment?.websites.length !== 0) }, 200, { "cache-control": "no-store" });
});

const updateConnection = operation(function* (req: Request, grant: GrantSummary | undefined, env: Env) {
  if (!grant || !isRecord(grant.metadata) || (grant.expiresAt && grant.expiresAt <= Math.floor(Date.now()/1000)))
    return json({ error: "Connection unavailable or expired. Refresh Agent access." }, 404);
  const body = yield* readObject(req);
  const actor = str(grant.metadata.actor);
  if (grant.metadata.mode !== "site" && connectionCode(actor) && body.label !== undefined && Object.keys(body).length === 1) {
    const label = connectionLabel(body.label);
    yield* database(() => workspaceLabel(env, actor, label).run());
    return json({ label });
  }
  const original = { ...grant.metadata, scope: grant.scope.includes("write") ? "write" : "read" };
  return json(yield* editWebsites(env, actor, original, body));
});

const agentConnections = operation(function* (req: Request, api: OAuthHelpers, userId: string, env: Env) {
  if (req.method === "GET") return yield* listConnections(req, api, userId, env);
  if (req.method === "DELETE" || req.method === "PATCH") {
    const id = new URL(req.url).searchParams.get("id");
    if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) return json({ error: "Invalid connection." }, 400);
    const grant = yield* locateGrant(api, userId, g => g.id === id);
    if (req.method === "PATCH") return yield* updateConnection(req, grant, env);
    yield* platform(() => api.revokeGrant(id, userId));
    if (isRecord(grant?.metadata) && typeof grant.metadata.actor === "string") {
      const actor = grant.metadata.actor;
      yield* database(() => env.DB.batch([
        env.DB.prepare("INSERT INTO agent_websites(actor,version,websites,updated_at) VALUES (?1,1,'[]',unixepoch()) ON CONFLICT(actor) DO UPDATE SET version=version+1,websites='[]',updated_at=unixepoch()").bind(actor),
        env.DB.prepare("UPDATE site_actions SET status='withdrawn',updated_at=unixepoch(),decision='Connection revoked.' WHERE actor=?1 AND status='pending'").bind(actor),
        env.DB.prepare("DELETE FROM oauth_activity WHERE actor=?1").bind(actor),
        env.DB.prepare("DELETE FROM site_provisioning WHERE actor=?1 AND state='prepared'").bind(actor),
      ]));
    }
    return json({ ok: true });
  }
  return new Response(null, { status: 405 });
});

const manageOAuth = operation(function* (req: Request, env: Env, api: OAuthHelpers) {
  const isConsent = new URL(req.url).pathname === authorize;
  const identity = yield* resolveIdentity(req, env);
  if (!identity) {
    if (!isConsent) return json({ error: "Sign in to Edge Webmaster." }, 401);
    return consentPage('<h1>Sign in to Edge Webmaster</h1><p><a href="/" target="_blank" rel="noopener noreferrer">Open the dashboard</a>, sign in, then refresh this page.</p>', undefined, 401);
  }
  const userId = encodeURIComponent(identity.key);
  const work = isConsent ? authorizeAgent(req, api, userId, env) : agentConnections(req, api, userId, env);
  return yield* Effect.match(work, { onSuccess: response => response, onFailure: failure => {
    const error = failure instanceof BindingError ? failure.original : failure;
    if (isConsent && (error instanceof AuthorizationError || error instanceof OpError)) {
      return consentPage(`<h1>Could not connect this agent</h1><p>${escape(error.message)}</p>`, undefined, 400);
    }
    if (error instanceof OpError) return json({ error: error.message }, 400);
    console.warn("Agent OAuth request failed", { method: req.method, isConsent, kind: error instanceof Error ? error.name : "unknown" });
    return isConsent
      ? consentPage("<h1>Could not connect this agent</h1><p>Start a new connection from your client.</p>", undefined, 400)
      : json({ error: "Could not manage agent connections." }, 500);
  } });
});

function resourcePath(pathname: string) {
  if (pathname === protectedResource) return endpoint;
  const path = pathname.startsWith(protectedResource) ? pathname.slice(protectedResource.length) : pathname;
  return [endpoint, legacyEndpoint].includes(path) ? path : null;
}

function serveResource(req: Request, env: Env, ctx: ExecutionContext, server: OAuthAuthorizationServer<Env>, resource: string) {
  const { origin, pathname } = new URL(req.url);
  const metadata = { resource, authorization_servers: [origin], resource_name: "Edge Webmaster" };
  if (pathname === protectedResource) return Effect.succeed(json(metadata));
  if (/^Bearer ew_\S+$/i.test(req.headers.get("authorization") ?? "") && !pathname.startsWith(protectedResource)) {
    return handleMcp(req, env, ctx);
  }
  return platform(() => new OAuthResourceServer<Env, NonNullable<Parameters<typeof handleMcp>[3]>>({
    resourceMetadata: metadata,
    validateToken: bindings => (audience, token) => server.validateToken(audience, token, bindings),
    handler: { fetch: (request, bindings, context) => runRequest(handleMcp(request, bindings, context, context.props), request.signal) },
  }).fetch(req, env, ctx));
}

export function routeAgentOAuth(req: Request, env: Env, ctx: ExecutionContext) {
  const { origin, pathname } = new URL(req.url);
  if (env.PUBLIC_URL && new URL(env.PUBLIC_URL).origin !== origin) return null;
  const resource = resourcePath(pathname);
  const manage = pathname === authorize || pathname === "/api/agent-connections";
  if (!resource && !manage && !pathname.startsWith("/agent-oauth/") && pathname !== "/.well-known/oauth-authorization-server") return null;
  const server = agentServer(origin);
  if (manage) return manageOAuth(req, env, server.getOAuthApi(env));
  if (resource) return serveResource(req, env, ctx, server, origin + resource);
  return platform(() => server.fetch(req, env, ctx));
}
