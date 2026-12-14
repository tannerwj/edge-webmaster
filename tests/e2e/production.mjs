import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";

const base = new URL(process.env.BASE ?? "https://webmaster.tannerwj.dev").origin;
const site = process.env.SITE ?? "https://canmyagent.com/";
const zone = process.env.ZONE ?? "https://tannerwj.dev/";
const endpoint = base + "/mcp";
const access = process.env.EW_ACCESS;
assert.ok(access?.startsWith("eyJ"), "Supply a current Cloudflare Access token in EW_ACCESS.");
const adminHeaders = { cookie: "CF_Authorization=" + access };
function admin(path, options = {}) {
  return fetch(base + path, { ...options, redirect: "manual", headers: { ...adminHeaders, ...options.headers } });
}
async function json(response, status, label) {
  assert.equal(response.status, status, label);
  return response.json();
}
const form = body => ({ method: "POST", body: new URLSearchParams(body), redirect: "manual" });
const anonymous = await fetch(endpoint, { method: "POST", redirect: "manual" });
assert.equal(anonymous.status, 401);
const resourceUrl = anonymous.headers.get("www-authenticate")?.match(/resource_metadata="([^"]+)"/)?.[1];
assert.ok(resourceUrl);
const resource = await json(await fetch(new URL(resourceUrl, base)), 200, "MCP resource metadata");
assert.equal(resource.resource, endpoint);
const server = await json(await fetch(base + "/.well-known/oauth-authorization-server"), 200, "OAuth server metadata");
for (const path of [server.authorization_endpoint, server.token_endpoint, server.registration_endpoint]) {
  assert.equal(new URL(path).origin, base);
}

const status = await json(await admin("/api/status"), 200, "Authenticated dashboard status");
for (const connector of status.connectors) console.log(connector.name, connector.status);
const redirect_uri = "http://127.0.0.1:52345/callback";
const client_name = "Production verification " + randomBytes(5).toString("hex");
const registration = await json(await fetch(server.registration_endpoint, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ redirect_uris: [redirect_uri], client_name, token_endpoint_auth_method: "none" }),
}), 201, "Client registration");
const { client_id } = registration;

async function consent(scope) {
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(16).toString("hex");
  const request = new URLSearchParams({
    client_id, redirect_uri, code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256", response_type: "code", state, resource: endpoint,
  });
  const page = await admin(new URL(server.authorization_endpoint).pathname + "?" + request);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Read only/);
  assert.match(html, /Read and write/);
  const handle = html.match(/name="handle" value="([^"]+)"/)?.[1];
  assert.ok(handle);
  const cookies = page.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  const approved = await admin(new URL(server.authorization_endpoint).pathname, {
    ...form({ handle, decision: "approve", scope, access: "direct" }),
    headers: { cookie: adminHeaders.cookie + "; " + cookies, origin: base },
  });
  assert.equal(approved.status, 303);
  const callback = new URL(approved.headers.get("location"));
  assert.equal(callback.searchParams.get("state"), state);
  return json(await fetch(server.token_endpoint, form({
    grant_type: "authorization_code", code: callback.searchParams.get("code"),
    client_id, redirect_uri, code_verifier: verifier, resource: endpoint,
  })), 200, "PKCE exchange");
}

function rpc(token, method, params = {}) {
  return fetch(endpoint, {
    method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), redirect: "manual",
  });
}
async function result(token, method, params) {
  const response = await json(await rpc(token, method, params), 200, method);
  assert.ok(response.result && !response.result.isError, response.result?.content?.[0]?.text?.slice(0, 300) ?? method);
  return response.result.structuredContent ?? response.result;
}
async function execute(token, code) {
  const output = await result(token, "tools/call", { name: "execute", arguments: { code } });
  const data = output.content ? JSON.parse(output.content[0].text) : output;
  return data.value;
}
const args = { site_url: site };
const cloudflareArgs = { site_url: zone, user_agent: "GPTBot" };
const cloudflare = status.connectors.some(c => c.namespace === "cloudflare" && c.credentials_present);
let failures = 0;
async function check(label, action) {
  try {
    console.log("PASS", label, await action() ?? "");
  } catch (error) {
    failures++;
    console.error("FAIL", label, error.message.split("\n")[0]);
  }
}
try {
  const read = await consent("read");
  const write = await consent("write");
  for (const [scope, token] of [["read", read.access_token], ["write", write.access_token]]) {
    const catalog = JSON.stringify(await result(token, "tools/list"));
    assert.match(catalog, /get_url_submission_quota/);
    assert.equal(catalog.includes("bing_submit_urls") || catalog.includes("submit_urls(args:"), scope === "write");
    if (cloudflare) {
      assert.match(catalog, /get_ai_crawl_report/);
      assert.equal(catalog.includes("update_ai_crawl_settings"), scope === "write");
    }
    console.log("PASS live OAuth consent and", scope, "catalog");
  }
  const token = read.access_token;
  const inspect = (label, expression, validate) => check(label, async () => {
    const value = await execute(token, "return await " + expression + ";");
    assert.ok(value && !value.error, "Provider result missing");
    return validate(value);
  });
  await Promise.all([
    inspect("Google Search Console query report", `gsc.query_search_analytics(${JSON.stringify({ site_url: "sc-domain:" + new URL(site).hostname, dimensions: ["query"], row_limit: 25 })})`, v => { assert.ok(Array.isArray(v.rows)); return v.rows.length + " rows"; }),
    inspect("GA4 traffic report", `ga4.run_report(${JSON.stringify({ property_id: status.connectors.find(c => c.namespace === "ga4")?.health?.propertyIds?.[0], dimensions: ["sessionDefaultChannelGroup"], metrics: ["sessions"], limit: 25 })})`, v => { assert.ok(Array.isArray(v.dimensionHeaders)); return (v.rows?.length ?? 0) + " rows"; }),
    inspect("Bing search queries", `bing.get_query_stats(${JSON.stringify(args)})`, v => { assert.ok(Array.isArray(v)); return v.length + " rows"; }),
    inspect("Bing URL submission quota", `bing.get_url_submission_quota(${JSON.stringify(args)})`, v => { assert.equal(typeof v.DailyQuota, "number"); return v.DailyQuota + " daily quota"; }),
    inspect("Bing index details", `bing.get_url_info(${JSON.stringify({ ...args, url: site })})`, v => Object.keys(v).length + " fields"),
    inspect("Bing sitemaps", `bing.list_sitemaps(${JSON.stringify(args)})`, v => { assert.ok(Array.isArray(v)); return v.length + " sitemaps"; }),
    inspect("PageSpeed mobile report", `pagespeed.run(${JSON.stringify({ url: site, strategy: "mobile" })})`, v => { assert.equal(typeof v.result.score, "number"); return Math.round(v.result.score * 100) + "/100"; }),
    inspect("CrUX origin lookup", `pagespeed.crux_record(${JSON.stringify({ origin: process.env.CRUX_ORIGIN ?? "https://www.google.com" })})`, v => { assert.ok(v.metrics); return Object.keys(v.metrics).length + " metrics"; }),
    ...(cloudflare ? [
      inspect("Cloudflare zone discovery", "cloudflare.list_zones({})", v => { assert.ok(v.zones.some(z => z.site_url === zone)); return v.zones.length + " visible zones"; }),
      inspect("Cloudflare crawler report", `cloudflare.get_ai_crawl_report(${JSON.stringify(cloudflareArgs)})`, v => { assert.ok(Array.isArray(v.rows)); return v.rows.length + " crawler groups"; }),
      inspect("Cloudflare crawler paths", `cloudflare.get_ai_crawl_report(${JSON.stringify({ ...cloudflareArgs, report: "paths" })})`, v => { assert.ok(Array.isArray(v.rows)); return v.rows.length + " groups"; }),
      inspect("Cloudflare crawler transfers", `cloudflare.get_ai_crawl_report(${JSON.stringify({ ...cloudflareArgs, report: "transfers" })})`, v => { assert.ok(Array.isArray(v.rows)); return v.rows.length + " groups"; }),
      inspect("Cloudflare crawler policy", `cloudflare.get_ai_crawl_settings(${JSON.stringify(cloudflareArgs)})`, v => { assert.ok(v.settings); return Object.keys(v.settings).length + " settings"; }),
      inspect("Cloudflare WAF crawler blocks", `cloudflare.list_crawler_blocks(${JSON.stringify(cloudflareArgs)})`, v => { assert.ok(Array.isArray(v.rules)); return v.rules.length + " managed rules"; }),
    ] : []),
  ]);
  if (process.env.EW_REPEAT_BING_HOME === "yes") {
    await check("Bing repeat homepage submission", async () => {
      const submitted = await execute(write.access_token, `return await bing.submit_urls(${JSON.stringify({ ...args, urls: [site] })});`);
      assert.equal(submitted.submitted, 1);
      return "one existing public URL accepted";
    });
  }
  if (cloudflare && process.env.EW_REPEAT_CRAWL_POLICY === "yes") {
    await check("Cloudflare same-value policy write", async () => {
      const current = () => execute(token, `return await cloudflare.get_ai_crawl_settings(${JSON.stringify({ site_url: zone })});`);
      const { settings } = await current();
      assert.equal(typeof settings.is_robots_txt_managed, "boolean");
      await execute(write.access_token, `return await cloudflare.update_ai_crawl_settings(${JSON.stringify({
        site_url: zone, is_robots_txt_managed: settings.is_robots_txt_managed,
      })});`);
      assert.deepEqual((await current()).settings, settings);
      return "original policy verified after PUT";
    });
  }
  assert.equal((await rpc(token, "tools/call", {
    name: "bing_submit_urls", arguments: { ...args, urls: [site] },
  })).status, 403);
  console.log("PASS read-only live OAuth token rejects Bing write");
  const renewed = await json(await fetch(server.token_endpoint, form({
    grant_type: "refresh_token", refresh_token: read.refresh_token, client_id, resource: endpoint,
  })), 200, "Token refresh");
  assert.ok(renewed.access_token);
  console.log("PASS live OAuth token refresh");
} finally {
  const grants = await json(await admin("/api/agent-connections"), 200, "Agent access grants");
  for (const grant of grants.items.filter(item => item.clientId === client_id || item.metadata?.name === client_name)) {
    await json(await admin("/api/agent-connections?id=" + encodeURIComponent(grant.id), { method: "DELETE" }), 200, "Revoke test grant");
  }
}
await check("Live site-scoped automation token", async () => {
  const { record, token } = await json(await admin("/api/tokens", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: client_name, scope: "read", grants: { bing: [site] }, expires_in_days: 1 }),
  }), 200, "Create temporary automation token");
  try {
    const catalog = JSON.stringify(await result(token, "tools/list"));
    assert.match(catalog, /get_url_submission_quota/);
    assert.doesNotMatch(catalog, /declare const gsc|gsc_list_sites|bing_list_sites/);
    assert.equal(typeof (await execute(token, `return await bing.get_url_submission_quota(${JSON.stringify(args)});`)).DailyQuota, "number");
    const forbidden = await json(await rpc(token, "tools/call", {
      name: "bing_get_url_submission_quota", arguments: { site_url: "https://outside-grant.invalid/" },
    }), 200, "Property restriction");
    assert.equal(forbidden.result?.isError, true);
    assert.match(forbidden.result.content[0].text, /does not have access/);
  } finally {
    await json(await admin("/api/tokens/" + encodeURIComponent(record.id), { method: "DELETE" }), 200, "Revoke temporary automation token");
  }
  assert.equal((await rpc(token, "tools/list")).status, 401);
  return "allowed site, denied other site, revoked token";
});
if (failures) process.exitCode = 1;
