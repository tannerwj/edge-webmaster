import { AuthorizationError, OAuthAuthorizationServer, OAuthResourceServer, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { handleMcp } from "./mcp";
import { resolveIdentity } from "./prefs";
import type { Env } from "./registry";
import { json, randomToken, str } from "./util";

const endpoint = "/mcp";
const legacyEndpoint = "/mcp/connect";
const protectedResource = "/.well-known/oauth-protected-resource";
const authorize = "/agent-oauth/authorize";
const scopes = ["read", "write"];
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
  .actions{display:flex;flex-wrap:wrap;gap:10px}button{font:inherit;font-weight:650;min-height:44px;padding:8px 16px;border-radius:8px;cursor:pointer;border:1px solid #73847965}button[value=approve]{background:#24705f;border-color:#24705f;color:white}
  </style><main>${body}</main></html>`, { headers: output, status });
}

async function authorizeAgent(req: Request, api: OAuthHelpers, userId: string) {
  if (req.method === "GET") {
    const request = await api.parseAuthRequest(req);
    const client = await api.describeConsent(request);
    const transaction = await api.beginConsent(request);
    return consentPage(`<h1>Connect ${escape(client.clientName)}</h1>
      <p>Authorize this agent to use your connected webmaster tools. It will return to <strong>${escape(client.redirectHost)}</strong>.</p>
      <form method="post" action="${authorize}"><input type="hidden" name="handle" value="${escape(transaction.handle)}">
      <fieldset><legend>Permissions</legend><label><input type="radio" name="scope" value="read" checked> Read only</label>
      <label><input type="radio" name="scope" value="write"> Read and write</label></fieldset>
      <p>Write access can submit sitemaps and IndexNow URLs. You can revoke access in Agent access.</p>
      <div class="actions"><button name="decision" value="approve">Allow access</button><button name="decision" value="deny">Cancel</button></div></form>`, transaction.headers);
  }
  return submitConsent(req, api, userId);
}

async function submitConsent(req: Request, api: OAuthHelpers, userId: string) {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const form = await req.formData();
  const handle = str(form.get("handle"));
  if (form.get("decision") === "deny") {
    const denied = await api.denyConsent(req, handle);
    return new Response(null, { status: 303, headers: denied.headers });
  }
  const scope = form.get("scope");
  if (form.get("decision") !== "approve" || (scope !== "read" && scope !== "write")) {
    return consentPage("<h1>Choose a permission</h1><p>Go back and choose Read only or Read and write.</p>", undefined, 400);
  }
  const { request, headers } = await api.approveConsent(req, handle, { scope: [scope] });
  const client = await api.describeConsent(request);
  const name = client.clientName.slice(0, 100);
  const { redirectTo } = await api.completeAuthorization({
    request, userId, scope: [scope],
    metadata: { name, redirectHost: client.redirectHost },
    props: { id: randomToken("oauth:"), name, scope },
  });
  headers.set("location", redirectTo);
  return new Response(null, { status: 303, headers });
}

async function agentConnections(req: Request, api: OAuthHelpers, userId: string) {
  if (req.method === "GET") {
    const cursor = new URL(req.url).searchParams.get("cursor") ?? undefined;
    return json(await api.listUserGrants(userId, { cursor }));
  }
  if (req.method === "DELETE") {
    const id = new URL(req.url).searchParams.get("id");
    if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) return json({ error: "Invalid connection." }, 400);
    await api.revokeGrant(id, userId);
    return json({ ok: true });
  }
  return new Response(null, { status: 405 });
}

async function manageOAuth(req: Request, env: Env, api: OAuthHelpers) {
  const isConsent = new URL(req.url).pathname === authorize;
  const identity = await resolveIdentity(req, env);
  if (!identity) {
    if (!isConsent) return json({ error: "Sign in to Edge Webmaster." }, 401);
    return consentPage('<h1>Sign in to Edge Webmaster</h1><p><a href="/" target="_blank" rel="noopener noreferrer">Open the dashboard</a>, sign in, then refresh this page.</p>', undefined, 401);
  }
  const userId = encodeURIComponent(identity.key);
  try {
    return isConsent ? await authorizeAgent(req, api, userId) : await agentConnections(req, api, userId);
  } catch (error) {
    if (isConsent && error instanceof AuthorizationError) {
      return consentPage(`<h1>Could not connect this agent</h1><p>${escape(error.message)}</p>`, undefined, 400);
    }
    console.warn("Agent OAuth request failed", { method: req.method, isConsent, kind: error instanceof Error ? error.name : "unknown" });
    return isConsent
      ? consentPage("<h1>Could not connect this agent</h1><p>Start a new connection from your client.</p>", undefined, 400)
      : json({ error: "Could not manage agent connections." }, 500);
  }
}

function resourcePath(pathname: string) {
  if (pathname === protectedResource) return endpoint;
  const path = pathname.startsWith(protectedResource) ? pathname.slice(protectedResource.length) : pathname;
  return [endpoint, legacyEndpoint].includes(path) ? path : null;
}

function serveResource(req: Request, env: Env, ctx: ExecutionContext, server: OAuthAuthorizationServer<Env>, resource: string) {
  const { origin, pathname } = new URL(req.url);
  const metadata = { resource, authorization_servers: [origin], resource_name: "Edge Webmaster" };
  if (pathname === protectedResource) return json(metadata);
  if (/^Bearer ew_\S+$/i.test(req.headers.get("authorization") ?? "") && !pathname.startsWith(protectedResource)) {
    return handleMcp(req, env, ctx);
  }
  return new OAuthResourceServer<Env, NonNullable<Parameters<typeof handleMcp>[3]>>({
    resourceMetadata: metadata,
    validateToken: bindings => (audience, token) => server.validateToken(audience, token, bindings),
    handler: { fetch: (request, bindings, context) => handleMcp(request, bindings, context, context.props) },
  }).fetch(req, env, ctx);
}

export function routeAgentOAuth(req: Request, env: Env, ctx: ExecutionContext) {
  const { origin, pathname } = new URL(req.url);
  if (env.PUBLIC_URL && new URL(env.PUBLIC_URL).origin !== origin) return null;
  const resource = resourcePath(pathname);
  const manage = pathname === authorize || pathname === "/api/agent-connections";
  if (!resource && !manage && !pathname.startsWith("/agent-oauth/") && pathname !== "/.well-known/oauth-authorization-server") return null;
  const server = new OAuthAuthorizationServer<Env>({
    issuer: origin, authorizeEndpoint: authorize, tokenEndpoint: "/agent-oauth/token",
    clientRegistrationEndpoint: "/agent-oauth/register", scopesSupported: scopes,
    resources: [origin + endpoint, origin + legacyEndpoint], defaultResource: origin + endpoint,
  });
  if (manage) return manageOAuth(req, env, server.getOAuthApi(env));
  if (resource) return serveResource(req, env, ctx, server, origin + resource);
  return server.fetch(req, env, ctx);
}
