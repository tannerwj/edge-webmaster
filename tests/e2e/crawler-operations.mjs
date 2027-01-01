import assert from "node:assert/strict";

const { BASE: base, SETUP_TOKEN, MODE: mode } = process.env;
const site = "https://new.example.com/";
const login = await fetch(base + "/api/login", { method: "POST", body: JSON.stringify({ token: SETUP_TOKEN }) });
assert.equal(login.status, 200);
const cookie = login.headers.get("set-cookie").split(";")[0];
const admin = (path, payload, method = "POST") => fetch(base + path, {
  method, headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(payload),
});

const cloudflare = "/api/connectors/cloudflare-ai-crawl";
assert.equal((await admin(cloudflare + "/configure", { api_key: "cloudflare-fixture" })).status, 200);
assert.equal((await admin("/api/connectors/bing-webmaster/configure", { api_key: "bing-fixture" })).status, 200);

async function issue(scope, grants) {
  const res = await admin("/api/tokens", { name: "crawler probe " + scope, scope, grants });
  assert.equal(res.status, 200);
  return res.json();
}

const write = await issue("write", { cloudflare: [site], bing: [site] });
const read = await issue("read");
async function rpc(connection, method, params) {
  const response = await fetch(base + "/mcp", {
    method: "POST", headers: { authorization: "Bearer " + connection.token, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return { status: response.status, ...await response.json() };
}

const rawCall = (name, args, connection = write) => rpc(connection, "tools/call", { name, arguments: args });
async function result(name, args, connection = write) {
  const res = await rawCall(name, args, connection);
  assert.equal(res.status, 200);
  assert.ok(res.result && !res.result.isError, res.result?.content?.[0]?.text ?? JSON.stringify(res.error));
  return res.result.structuredContent ?? res.result.content;
}

const discovery = await rpc(read, "tools/list");
if (mode === "code") {
  const declarations = discovery.result.tools.find(t => t.name === "execute").description;
  assert.match(declarations, /get_ai_crawl_report/);
  assert.doesNotMatch(declarations, /update_ai_crawl_settings/);
  const report = await result("execute", { code: `return await cloudflare.get_ai_crawl_report({site_url: "${site}"})` });
  assert.match(JSON.stringify(report), /GPTBot/);
} else {
  assert.ok(discovery.result.tools.some(t => t.name === "cloudflare_get_ai_crawl_report"));
  const catalog = (await rpc(write, "tools/list")).result.tools;
  assert.equal(catalog.find(t => t.name === "bing_remove_site").annotations.destructiveHint, true);
}
assert.deepEqual((await result("cloudflare_list_zones", {}, read)).zones.map(z => z.site_url), [site]);
const browserReport = await admin("/api/reports/cloudflare_get_ai_crawl_report", { site_url: site });
assert.equal(browserReport.status, 200);
assert.equal((await browserReport.json()).result.rows[0].count, 15);
assert.equal((await result("cloudflare_get_ai_crawl_report", { site_url: site }, read)).rows[0].count, 15);

const settings = { site_url: site, ai_training: "block" };
assert.equal((await rawCall("cloudflare_update_ai_crawl_settings", settings, read)).status, 403);
const denied = await rawCall("cloudflare_update_ai_crawl_settings", { ...settings, site_url: "https://other.example.com/" });
assert.match(denied.result.content[0].text, /does not have access/);
assert.equal((await result("cloudflare_update_ai_crawl_settings", settings)).ai_training, "block");
const saved = (await result("cloudflare_get_ai_crawl_settings", { site_url: site }, read)).settings;
assert.deepEqual(saved, { ai_bots_protection: "disabled", ai_training: "block", is_robots_txt_managed: true });

const block = { site_url: site, crawler: "GPTBot", blocked: true };
await result("cloudflare_set_crawler_block", block);
await result("cloudflare_set_crawler_block", block);
const list = () => result("cloudflare_list_crawler_blocks", { site_url: site }, read);
assert.deepEqual((await list()).rules.map(rule => rule.ref), ["edge_webmaster_crawler_gptbot"]);
await result("cloudflare_set_crawler_block", { ...block, blocked: false });
assert.deepEqual((await list()).rules, []);

const urls = [site + "article?lang=en"];
const args = { site_url: site };
assert.equal((await result("bing_get_url_submission_quota", args, read)).DailyQuota, 10);
assert.equal((await result("bing_get_url_backlinks", { ...args, url: urls[0] }, read)).TotalPages, 1);
assert.equal((await result("bing_get_url_info", { ...args, url: urls[0] }, read)).Url, urls[0]);
assert.equal((await rawCall("bing_submit_urls", { ...args, urls }, read)).status, 403);
assert.match((await rawCall("bing_submit_urls", { ...args, urls: ["https://other.example.com/"] })).result.content[0].text, /within the Bing property/);
const submitted = await result("bing_submit_urls", { ...args, urls: [...urls, ...urls] });
assert.equal(submitted.submitted, 1);
assert.equal(submitted.quota_consumed, 1);
assert.deepEqual(submitted.quota_before, { daily: 10, monthly: 50 });
const sitemap_url = site + "sitemap.xml";
await result("bing_submit_sitemap", { ...args, sitemap_url });
assert.deepEqual((await result("bing_list_sitemaps", args, read)).result, [sitemap_url]);
await result("bing_remove_sitemap", { ...args, sitemap_url });
assert.deepEqual((await result("bing_list_sitemaps", args, read)).result, []);
assert.match((await result("bing_find_ai_performance", args, read)).dashboard, /^https:\/\/www\.bing\.com/);
const url = urls[0];
assert.equal((await result("bing_request_fetch", { ...args, url })).requested, url);
assert.equal((await result("bing_get_content_submission_quota", args, read)).DailyQuota, 3);
assert.equal((await result("bing_submit_content", { ...args, url, html: "<p>猫</p>" })).submitted, url);
const crawl_rates = Array.from({ length: 24 }, (_, i) => i < 8 ? 6 : 5);
assert.deepEqual((await result("bing_update_crawl_schedule", { ...args, crawl_rates })).CrawlRate, crawl_rates);
const removal = { ...args, url, target: "page", removal: "full" };
await result("bing_block_search_url", removal);
assert.deepEqual((await result("bing_list_search_blocks", args, read)).result.map(item => item.Url), [url]);
await result("bing_unblock_search_url", removal);
assert.deepEqual((await result("bing_list_search_blocks", args, read)).result, []);
assert.match((await rawCall("bing_remove_site", args)).result.content[0].text, /confirm_site_url/);
assert.equal((await result("bing_remove_site", { ...args, confirm_site_url: site })).removed, site);

assert.equal((await admin(cloudflare, undefined, "DELETE")).status, 200);
assert.equal((await admin("/api/connectors/bing-webmaster", undefined, "DELETE")).status, 200);
for (const { record } of [write, read]) assert.equal((await admin("/api/tokens/" + record.id, undefined, "DELETE")).status, 200);
console.log(`PASS ${mode} MCP and dashboard Cloudflare reports, policy and crawler controls, Bing URL and sitemap operations, scoped access`);
