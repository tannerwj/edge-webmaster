import * as Effect from "effect/Effect";
import { runRequest } from "./effects/worker";
import { operation, database, platform, bodyIO, BindingError } from "./effects/program";
import { AuthorizationError, type OAuthAuthorizationServer, OAuthResourceServer, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { agentServer, locateGrant } from "./oauth-server";
import { handleMcp } from "./mcp";
import { resolveIdentity } from "./prefs";
import type { Env } from "./registry";
import { isRecord, json, OpError, randomToken, str } from "./util";
import { permissionFor, storedPermission } from "./policy";

const endpoint = "/mcp";
const legacyEndpoint = "/mcp/connect";
const protectedResource = "/.well-known/oauth-protected-resource";
const authorize = "/agent-oauth/authorize";
const escape = (value: string) => value.replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[c]!);

function consentPage(body: string, headers?: Headers, status = 200) {
  const output = new Headers(headers);
  output.set("content-type", "text/html; charset=utf-8");
  output.set("cache-control", "no-store");
  output.set("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Connect an agent · Edge Webmaster</title><style>
  *{box-sizing:border-box}html{color-scheme:light dark}body{background:light-dark(#f5f6f1,#101814);color:light-dark(#182820,#eaf2eb);font:16px/1.5 system-ui;margin:0;padding:clamp(18px,8vh,80px) 16px}
  main{margin:auto;max-width:28rem;padding:clamp(20px,5vw,32px);border:1px solid #73847965;border-radius:18px;background:light-dark(#fff,#18231e);box-shadow:0 12px 36px #0001;overflow-wrap:anywhere}
  h1{font-size:clamp(23px,6vw,30px);line-height:1.15;margin:0}p{margin:12px 0;color:light-dark(#56665f,#b7c8bf)}fieldset{padding:0;border:0;margin:20px 0}legend{font-weight:650;margin-bottom:8px}
  label{display:flex;align-items:center;gap:10px;padding:10px 12px;margin:6px 0;border:1px solid #73847965;border-radius:9px;cursor:pointer}label:has(:checked){border-color:#3b9277;background:#3b927716}input{accent-color:#24705f}
  select,input[type=text]{width:100%;font:inherit;padding:10px;border:1px solid #73847965;border-radius:9px;background:transparent;color:inherit}fieldset{min-width:0}small{display:block;margin:8px 0}
  form:not(:has(optgroup option:checked)):not(:has(.setup :checked:not([value=""]),.setup input[type=text]:not(:placeholder-shown))) .setup{display:none}
  .actions{display:flex;flex-wrap:wrap;gap:10px}button{font:inherit;font-weight:650;min-height:44px;padding:8px 16px;border-radius:8px;cursor:pointer;border:1px solid #73847965}button[value=approve]{background:#24705f;border-color:#24705f;color:white}
  </style><main>${body}</main></html>`, { headers: output, status });
}

const consentChoices = operation(function* (env: Env) {
  const { results } = yield* database(() => env.DB.prepare("SELECT site_url,revision FROM sites ORDER BY site_url LIMIT 1001")
    .all<{ site_url: string; revision: number }>());
  const sites = results.slice(0, 1000).map(site =>
    `<option value="${site.revision}|${escape(site.site_url)}">${escape(new URL(site.site_url).hostname)}</option>`);
  return `<fieldset><legend>Access</legend><select required name="access" aria-label="Choose access">
    <option value="">Choose access…</option>
    ${sites.length ? '<optgroup label="One site · workspace tools">' + sites.join("") + '</optgroup>' : ""}
    <option value="review">All sites · provider reads</option>
    <option value="direct">All sites · direct tools</option></select>
    <small>One site includes its current links and PageSpeed through site reports. All sites includes future sites and direct provider reads.</small>
    ${results.length > 1000 ? "<small>For sites beyond this list, create a website token in the dashboard.</small>" : ""}
    </fieldset>`;
});

function consentSettings(form: FormData) {
  const access = form.get("access");
  const account = str(form.get("ga4")).trim();
  const gsc = str(form.get("gsc"));
  const selected = { ...(gsc && { gsc }), ...(account && { ga4: account }),
    ...(form.has("bing") && { bing: true }), ...(form.has("indexnow") && { indexnow: true }) };
  const onboarding = Object.keys(selected).length ? selected : undefined;
  if (onboarding && (access === "direct" || access === "review"))
    throw new OpError("Select one website for property setup.");
  if (access === "direct" || access === "review") return { mode: access };
  const parts = str(access).split("|");
  if (parts.length !== 2) throw new OpError("Go back and choose the website or workspace access for this agent.");
  return { mode: "site", site_url: parts[1], revision: Number(parts[0]), onboarding };
}

const setupOptions = `<fieldset class="setup"><legend>Property setup · optional</legend>
  <small>For Read and write on one website. Choose only missing properties. The agent can create, verify, link and collect reports for these services. Submissions still need your approval.</small>
  <small>Search Console</small><select name="gsc" aria-label="Search Console property setup">
    <option value="">Keep current access</option><option value="prefix">HTTPS prefix · this host</option>
    <option value="domain">Domain · publish TXT separately</option>
    <option value="domain_cloudflare">Domain · add Google TXT via Cloudflare</option></select>
  <small>Domain access includes all protocols and subdomains. The Cloudflare option can add only Google’s verification record to this exact zone. It requires Zone Read and DNS Write.</small>
  <label><input type="checkbox" name="bing">Bing Webmaster Tools</label>
  <label><input type="checkbox" name="indexnow">IndexNow key file</label>
  <small>Allow one new GA4 property and web stream by entering the parent account ID. Find it in <a href="/connections/google-analytics" target="_blank" rel="noopener noreferrer">Google Analytics 4 → Test connection</a>.</small>
  <input type="text" name="ga4" inputmode="numeric" maxlength="22" pattern="[1-9][0-9]{0,21}" autocomplete="off" placeholder="GA4 account ID (optional)" aria-label="GA4 account ID">
  </fieldset>`;

const authorizeAgent = operation(function* (req: Request, api: OAuthHelpers, userId: string, env: Env) {
  if (req.method === "GET") {
    const request = yield* platform(() => api.parseAuthRequest(req));
    const client = yield* platform(() => api.describeConsent(request));
    const transaction = yield* platform(() => api.beginConsent(request));
    return consentPage(`<h1>Connect ${escape(client.clientName)}</h1>
      <p>Authorize this agent to use your connected webmaster tools. It will return to <strong>${escape(client.redirectHost)}</strong>.</p>
      <form method="post" action="${authorize}"><input type="hidden" name="handle" value="${escape(transaction.handle)}">
      ${yield* consentChoices(env)}
      <fieldset><legend>Permissions</legend><label><input type="radio" name="scope" value="read" checked> Read only</label>
      <label><input type="radio" name="scope" value="write"> Read and write</label></fieldset>
      ${setupOptions}
      <p>Write lets the agent update workspace data. With direct tools it can also change connected services, submit URLs and spend approved budgets. Revoke connections in Agent access.</p>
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
  const scope = form.get("scope");
  if (form.get("decision") !== "approve" || (scope !== "read" && scope !== "write")) {
    return consentPage("<h1>Choose a permission</h1><p>Go back and choose Read only or Read and write.</p>", undefined, 400);
  }
  const permission = yield* permissionFor(env, { ...consentSettings(form), scope });
  const actor = randomToken("oauth:");
  const { request, headers } = yield* platform(() => api.approveConsent(req, handle, { scope: [scope] }));
  const client = yield* platform(() => api.describeConsent(request));
  const name = client.clientName.slice(0, 100);
  const { redirectTo } = yield* platform(() => api.completeAuthorization({
    request, userId, scope: [scope],
    metadata: { name, actor, redirectHost: client.redirectHost, mode: permission.mode, grants: permission.grants ?? undefined, onboarding: permission.onboarding },
    props: { id: actor, name, ...storedPermission(permission) },
  }));
  headers.set("location", redirectTo);
  return new Response(null, { status: 303, headers });
});

const agentConnections = operation(function* (req: Request, api: OAuthHelpers, userId: string, env: Env) {
  if (req.method === "GET") {
    const cursor = new URL(req.url).searchParams.get("cursor") ?? undefined;
    return json(yield* platform(() => api.listUserGrants(userId, { cursor })));
  }
  if (req.method === "DELETE") {
    const id = new URL(req.url).searchParams.get("id");
    if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) return json({ error: "Invalid connection." }, 400);
    const grant = yield* locateGrant(api, userId, g => g.id === id);
    yield* platform(() => api.revokeGrant(id, userId));
    if (isRecord(grant?.metadata) && typeof grant.metadata.actor === "string") {
      const actor = grant.metadata.actor;
      yield* database(() => env.DB.batch([
        env.DB.prepare("UPDATE site_actions SET status='withdrawn',updated_at=unixepoch(),decision='Connection revoked.' WHERE actor=?1 AND status='pending'").bind(actor),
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
