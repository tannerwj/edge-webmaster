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
const root = "https://raw.example.com/";
const managed = "https://managed.example.com/";
const saved = await fetch(base+"/api/workspace/save_site", {method:"POST",
  headers:{ cookie:session, "content-type":"application/json" },
  body:JSON.stringify({site_url:managed,name:"Managed",profile:{},properties:{gsc:"sc-domain:example.com"}})});
assert.equal(saved.status,200);
for (const [scope, resource, access, setup, invalid] of [
  ["read", endpoint, "direct"], ["write", endpoint, "direct"], ["write", compatibilityEndpoint, "direct"],
  ["write", endpoint, "review"], ["write", endpoint, "2|" + root], ["read", endpoint, "2|" + root],
  ["read", endpoint, "", {}, true], ["write", endpoint, "1|" + root, {}, true],
  ["write", endpoint, "review", { bing: "on" }, true],
  ["read", endpoint, "2|" + root, { indexnow: "on" }, true],
  ["write", endpoint, "1|" + managed, { level:"managed", parent:"choose" }, true],
  ["write", endpoint, "1|" + managed, { level:"managed", parent:"15" }],
  ["write", endpoint, "2|" + root, { level:"custom", gsc:"domain", bing: "on", indexnow: "on", submissions:"sitemaps" }],
]) {
  const site_url = access.split("|")[1] || root;
  const pinned = access.includes("|");
  const direct = access === "direct";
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
  assert.ok(html.includes('value="2|' + root + '"'));
  assert.match(html, /Property setup/);
  assert.match(html, /domain_cloudflare/);
  assert.match(html, /value="managed">Manage this site/);
  assert.match(html, /value="15">Catalog · 15/);
  const form = { handle, decision: "approve", scope, access, ...setup, ...(!pinned && { label: "  Muse reporting " }) };
  const approved = await fetch(server.authorization_endpoint, {
    method: "POST", redirect: "manual", headers: { cookie: session + "; " + binding },
    body: new URLSearchParams(form),
  });
  if (invalid) {
    assert.equal(approved.status, 400);
    continue;
  }
  assert.equal(approved.status, 303);
  const code = new URL(approved.headers.get("location")).searchParams.get("code");
  const issued = await fetch(server.token_endpoint, { method: "POST", body: new URLSearchParams({
    grant_type: "authorization_code", code, client_id, redirect_uri: redirect, code_verifier: verifier, resource,
  }) });
  assert.equal(issued.status, 200);
  const { access_token, refresh_token } = await issued.json();
  const call = (method, params = {}, bearer = access_token) => fetch(resource, {
    method: "POST", headers: { authorization: "Bearer " + bearer, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const initialized = await call("initialize").then(r => r.json());
  assert.match(initialized.result.instructions, scope === "write" ? /This connection has read and write access/ : /This connection has read-only access/);
  const catalog = await call("tools/list").then(r => r.json());
  const tools = catalog.result.tools.map(tool => tool.name);
  assert.equal(tools.includes("gsc_list_sites"), !pinned);
  assert.equal(tools.includes("pagespeed_run"), !pinned);
  assert.equal(tools.includes("gsc_submit_sitemap"), direct && scope === "write");
  const discovered = await call("tools/call", { name: "search_tools", arguments: { query: "gsc_submit_sitemap" } }).then(r => r.json());
  const found = JSON.parse(discovered.result.content[0].text);
  assert.equal(found.some(tool => tool.name === "gsc_submit_sitemap"), direct && scope === "write");
  assert.ok(found.every(tool => !tool.description.includes("write-scope agent token")));
  const command = await call("tools/call", { name: "execute", arguments: { code: "return await gsc.query_search_analytics({site_url: 'sc-domain:example.com'});" } }).then(r => r.json());
  if (pinned) {
    assert.ok(command.result.isError);
    const context = await call("tools/call", { name: "execute", arguments: { code: "return sites.list_sites({});" } }).then(r => r.json());
    assert.deepEqual(JSON.parse(context.result.content[0].text).value.sites.map(s => s.site_url), [site_url]);
    const result = await call("tools/call", { name: "sites_get_context", arguments: { site_url: "https://code.example.com/" } }).then(r => r.json());
    assert.ok(result.result.isError);
  } else assert.match(command.result.content[0].text, /last search query/);
  if (!direct) {
    const denied = await call("tools/call", { name: "execute", arguments: { code: "return gsc.submit_sitemap({});" } }).then(r => r.json());
    assert.match(denied.result.content[0].text, /Unknown or unconfigured/);
  }
  let awaiting;
  const dashboard = (name, args) => fetch(base + "/api/workspace/" + name, { method: "POST",
    headers: { cookie: session, "content-type": "application/json" }, body: JSON.stringify(args) }).then(r => r.json());
  let preparedKey;
  const prepare = async bearer => {
    const result = await call("tools/call", { name: "indexnow_prepare_site", arguments: { site_url } }, bearer).then(r => r.json());
    return result.result.structuredContent.key;
  };
  if (setup) {
    assert.ok(tools.includes("bing_verify_site") && tools.includes("indexnow_prepare_site"));
    assert.ok(!tools.includes("gsc_verify_site") && !tools.includes("bing_submit_urls"));
    assert.ok(tools.includes("sites_submit_action"));
    assert.equal(tools.includes("ga4_create_property"),setup.level==="managed");
    const send = { site_url, operation:"gsc_submit_sitemap", external_id:"auto-"+setup.level, reason:"New index", urls:[site_url+setup.level+".xml"] };
    const sent = await call("tools/call", { name: "execute", arguments: { code: "return sites.submit_action("+JSON.stringify(send)+")" } }).then(r=>r.json());
    assert.equal(sent.result.structuredContent?.value.action.status,"succeeded",sent.result.content[0].text.slice(0,150));
    preparedKey = await prepare();
    assert.ok(preparedKey);
  } else if (pinned && scope === "write") {
    const action = async external_id => {
      const args = { site_url, operation: "gsc_submit_sitemap", external_id, reason: "New index", urls: [site_url + external_id + ".xml"] };
      const data = await call("tools/call", { name: "sites_propose_action", arguments: args }).then(r => r.json());
      const { id, digest } = data.result.structuredContent.action;
      return { site_url, id, digest, confirm: new URL(site_url).hostname };
    };
    const reviewed = await dashboard("send_action", await action("oauth-accepted"));
    assert.equal(reviewed.status, "succeeded", JSON.stringify(reviewed));
    awaiting = await action("oauth-withdrawn");
  }
  const refresh = await fetch(server.token_endpoint, { method: "POST", body: new URLSearchParams({
    grant_type: "refresh_token", refresh_token, client_id, resource,
  }) });
  assert.equal(refresh.status, 200);
  const renewed = (await refresh.json()).access_token;
  if (setup) assert.equal(await prepare(renewed), preparedKey);
  const inbox = base + "/api/agent-connections";
  assert.equal((await fetch(inbox)).status, 401);
  const { items } = await fetch(inbox, { headers: { cookie: session } }).then(r => r.json());
  const item = items[0];
  assert.ok(item.createdAt > 0 && item.lastConnectedAt >= item.createdAt && item.lastUsedAt >= item.createdAt);
  assert.equal(item.connectionCode, discovered.result.structuredContent.connection_code);
  assert.match(item.connectionCode, /^[a-zA-Z0-9_-]{10}$/);
  assert.ok(item.lastTool && typeof item.lastSuccess === "boolean");
  assert.equal(item.metadata.actor, undefined);
  assert.equal(item.redirectUri, undefined);
  if (!pinned) {
    assert.equal(item.label, "Muse reporting");
    const edit = body => fetch(inbox+"?id="+item.id, {method:"PATCH", headers:{cookie:session,"content-type":"application/json"}, body:JSON.stringify(body)});
    assert.equal((await edit({label:"No",websites:[]})).status,400);
    assert.equal((await edit({label:"a".repeat(81)})).status,400);
    assert.equal((await edit({label:"Studio"})).status,200);
    const again = await fetch(inbox,{headers:{cookie:session}}).then(r=>r.json());
    assert.equal(again.items[0].label,"Studio");
    assert.equal(again.items[0].lastConnectedAt,item.lastConnectedAt);
  }
  assert.deepEqual(items[0].scope, [scope]);
  assert.equal(items[0].metadata.mode, pinned ? "site" : access);
  const expected = setup && { bing:true, indexnow:true, ...(setup.parent && {ga4:setup.parent}) };
  assert.deepEqual(items[0].metadata.onboarding,expected);
  assert.equal(items[0].metadata.submissions,setup?.level==="managed" ? "all" : setup?.submissions);
  if (pinned) assert.deepEqual(items[0].metadata.grants.sites, [site_url]);
  else assert.equal(items[0].metadata.grants, undefined);
  if (setup && setup.level === "managed") {
    const other = "https://oauth-new.example.com/";
    const edit = (version,websites) => fetch(inbox+"?id="+items[0].id,{method:"PATCH",
      headers:{cookie:session,"content-type":"application/json"},body:JSON.stringify({version,websites})});
    const added = await edit(0,[{site_url,keep:true},{site_url:other,revision:0,scope:"read"}]);
    assert.equal(added.status,200);
    const agentSites = async bearer => (await call("tools/call",{name:"sites_list_sites",arguments:{}},bearer)
      .then(r=>r.json())).result.structuredContent.sites.map(s=>s.site_url);
    assert.deepEqual(await agentSites(renewed),[site_url,other]);
    assert.equal(await prepare(renewed),preparedKey);
    const narrowed = await edit(1,[{site_url:other,keep:true}]);
    assert.equal(narrowed.status,200);
    assert.deepEqual(await agentSites(renewed),[other]);
    assert.deepEqual(await agentSites(access_token),[other]);
    const denied = await call("tools/call",{name:"sites_get_context",arguments:{site_url}},renewed).then(r=>r.json());
    assert.equal(denied.result.isError,true);
    if (awaiting) assert.equal((await dashboard("get_action", awaiting)).status,"withdrawn");
  }
  assert.equal((await fetch(inbox + "?id=" + items[0].id, { method: "DELETE", headers: { cookie: session } })).status, 200);
  assert.equal((await call("tools/list")).status, 401);
  if (awaiting) assert.equal((await dashboard("get_action", awaiting)).status, "withdrawn");
}
console.log("PASS OAuth discovery, PKCE consent, optional website setup across refresh, read/write catalog, sandbox access, listing and revocation");
