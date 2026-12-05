import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";

const base = process.env.BASE;
const login = await fetch(base + "/api/login", {
  method: "POST", body: JSON.stringify({ token: process.env.SETUP_TOKEN }),
});
const session = login.headers.get("set-cookie").split(";")[0];
const endpoint = base + "/mcp";
const compatibilityEndpoint = base + "/mcp/connect";
const anonymous = await fetch(endpoint, { method: "POST" });
assert.equal(anonymous.status, 401);
const discovery = anonymous.headers.get("www-authenticate").match(/resource_metadata="([^"]+)"/)[1];
const metadata = await fetch(new URL(discovery, base)).then(r => r.json());
assert.equal(metadata.resource, endpoint);
const server = await fetch(metadata.authorization_servers[0] + "/.well-known/oauth-authorization-server").then(r => r.json());
const redirect = "http://127.0.0.1:52345/callback";
const registration = await fetch(server.registration_endpoint, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ redirect_uris: [redirect], client_name: "Synthetic agent", token_endpoint_auth_method: "none" }),
});
assert.equal(registration.status, 201);
const { client_id } = await registration.json();
for (const [scope, resource] of [["read", endpoint], ["write", endpoint], ["write", compatibilityEndpoint]]) {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const parameters = new URLSearchParams({ client_id, redirect_uri: redirect, code_challenge: challenge,
    code_challenge_method: "S256", response_type: "code", state: "probe", resource });
  const consent = await fetch(server.authorization_endpoint + "?" + parameters, { headers: { cookie: session } });
  assert.equal(consent.status, 200);
  const html = await consent.text();
  assert.match(html, /Read only/);
  assert.match(html, /Read and write/);
  assert.doesNotMatch(html, /name="connector"/);
  const handle = html.match(/name="handle" value="([^"]+)"/)[1];
  const binding = consent.headers.getSetCookie().map(cookie => cookie.split(";")[0]).join("; ");
  const form = { handle, decision: "approve", scope };
  const approved = await fetch(server.authorization_endpoint, {
    method: "POST", redirect: "manual", headers: { cookie: session + "; " + binding },
    body: new URLSearchParams(form),
  });
  assert.equal(approved.status, 303);
  const code = new URL(approved.headers.get("location")).searchParams.get("code");
  const issued = await fetch(server.token_endpoint, { method: "POST", body: new URLSearchParams({
    grant_type: "authorization_code", code, client_id, redirect_uri: redirect, code_verifier: verifier, resource,
  }) });
  assert.equal(issued.status, 200);
  const { access_token, refresh_token } = await issued.json();
  const call = (method, params = {}) => fetch(resource, {
    method: "POST", headers: { authorization: "Bearer " + access_token, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const initialized = await call("initialize").then(r => r.json());
  assert.match(initialized.result.instructions, scope === "write" ? /This connection has read and write access/ : /This connection has read-only access/);
  const catalog = await call("tools/list").then(r => r.json());
  const tools = catalog.result.tools.map(tool => tool.name);
  assert.ok(tools.includes("gsc_list_sites"));
  assert.ok(tools.includes("pagespeed_run"));
  assert.equal(tools.includes("gsc_submit_sitemap"), scope === "write");
  const discovered = await call("tools/call", { name: "search_tools", arguments: { query: "gsc_submit_sitemap" } }).then(r => r.json());
  const found = JSON.parse(discovered.result.content[0].text);
  assert.equal(found.some(tool => tool.name === "gsc_submit_sitemap"), scope === "write");
  assert.ok(found.every(tool => !tool.description.includes("write-scope agent token")));
  const command = await call("tools/call", { name: "execute", arguments: { code: "return await gsc.query_search_analytics({site_url: 'sc-domain:example.com'});" } }).then(r => r.json());
  assert.match(command.result.content[0].text, /last search query/);
  const refresh = await fetch(server.token_endpoint, { method: "POST", body: new URLSearchParams({
    grant_type: "refresh_token", refresh_token, client_id, resource,
  }) });
  assert.equal(refresh.status, 200);
  const inbox = base + "/api/agent-connections";
  assert.equal((await fetch(inbox)).status, 401);
  const { items } = await fetch(inbox, { headers: { cookie: session } }).then(r => r.json());
  assert.deepEqual(items[0].scope, [scope]);
  assert.equal(items[0].metadata.grants, undefined);
  assert.equal((await fetch(inbox + "?id=" + items[0].id, { method: "DELETE", headers: { cookie: session } })).status, 200);
  assert.equal((await call("tools/list")).status, 401);
}
console.log("PASS OAuth discovery, PKCE consent, read/write catalog, sandbox access, listing and revocation");
