import assert from "node:assert/strict";
import { admin, base, cookie, token, workspace } from "./site-client.mjs";

const site_url = "https://new.example.com/";
const properties = { gsc: "sc-domain:example.com", ga4: "321", bing: site_url, cloudflare: site_url, indexnow: site_url };
const site = { name: "Demo", site_url, properties, profile: {} };
const args = { site_url };
await admin("/api/connectors/cloudflare-ai-crawl/configure", { api_key: "cloudflare-fixture" });
await workspace("save_site", site);
const all = ["search", "google_ai", "analytics", "bing", "crawl", "referrals", "speed", "indexnow"];
const refreshed = await workspace("refresh", { ...args, sources: all });
const failed = refreshed.results.filter(r => r.error);
assert.deepEqual(failed.map(r => r.source), ["referrals"], JSON.stringify(failed));
const brief = await workspace("get_brief", args);
assert.equal(brief.reports.length, 7);
const report = key => brief.reports.find(row => row.source === key);
assert.equal(report("analytics").metrics.ai_sessions, 75);
assert.equal(report("analytics").metrics.ai_key_events, 12);
assert.equal(report("crawl").metrics.requests, 15);
assert.equal(report("bing").metrics.issue_records, 1);
assert.equal(report("google_ai").metrics.clicks, 28);
assert.equal(report("speed").metrics.mobile_score, 69);
assert.equal(report("indexnow").metrics.verified, 1);
assert.ok(brief.opportunities.some(item => item.kind === "overlap"));
const restricted = await token("write", { sites: [site_url], gsc: [properties.gsc], ga4: ["55"] });
const own = await restricted.execute(`return sites.get_brief(${JSON.stringify(args)});`);
assert.deepEqual(own.available, ["release", "logs", "sitemaps", "links", "inventory", "visibility", "evidence", "search", "google_ai"]);
assert.deepEqual(own.reports.map(row => row.source), ["google_ai", "search"]);
assert.ok(own.opportunities.every(item => item.source === "search"));
assert.ok((await restricted.call("sites_report_history", { ...args, source: "analytics" })).isError);
assert.ok((await restricted.call("sites_get_report", { ...args, source: "analytics", id: report("analytics").id })).isError);
assert.ok((await restricted.call("sites_refresh", { ...args, sources: ["speed"] })).isError);
const reviewed = own.opportunities[0];
const input = { ...args, id: reviewed.id, revision: 0, status: "done", note: "Reviewed this page." };
const saved = await restricted.value("sites_review_opportunity", input);
assert.equal(saved.revision, 1);
assert.ok((await restricted.call("sites_review_opportunity", input)).isError);
assert.equal((await restricted.value("sites_get_brief", args)).reviewed, 1);
await restricted.value("sites_refresh", { ...args, sources: ["search"] });
assert.equal((await restricted.value("sites_get_brief", args)).reviewed, 1);
const history = await restricted.value("sites_report_history", { ...args, source: "search" });
assert.equal(history.history.length, 1);

async function reconnect(account) {
  const start = await fetch(base + "/api/google/oauth-url", { headers: { cookie } });
  const state = new URL((await start.json()).url).searchParams.get("state");
  const callback = new URLSearchParams({ state, code: account });
  const done = await fetch(base + "/auth/google/callback?" + callback, { redirect: "manual" });
  assert.equal(done.status, 302);
}

await reconnect("broken-report");
const broken = await restricted.value("sites_refresh", { ...args, sources: ["search", "google_ai"] });
for (const source of broken.results) {
  assert.match(source.error, /invalid/);
  assert.doesNotMatch(source.error, /private diagnostic/);
  assert.equal(source.report, undefined);
}
const dashboard = await admin("/api/reports/gsc_get_trend", { site_url: properties.gsc }, 400);
assert.match(dashboard.error, /invalid/);
assert.doesNotMatch(dashboard.error, /private diagnostic/);
assert.deepEqual(await restricted.value("sites_report_history", { ...args, source: "search" }), history);
await reconnect("last");
const recovered = await restricted.value("sites_refresh", { ...args, sources: ["search"] });
assert.equal(recovered.results[0].report.metrics.clicks, 12);
console.log("PASS invalid Search Console data preserves daily history, hides provider text and permits a fresh report");
const detail = await restricted.value("sites_get_report", { ...args, source: "search", table: "Queries", limit: 1, offset: 2 });
assert.equal(detail.tables.Queries[0].clicks, 0);
assert.equal(detail.table_sizes.Queries, 3);
assert.equal(detail.tables.Pages, undefined);
const hidden = await token("read", { sites: [site_url] });
assert.deepEqual((await hidden.value("sites_get_brief", args)).reports, []);
await workspace("save_site", { ...site, properties: { ...properties, gsc: site_url }, revision: 1 });
assert.deepEqual((await restricted.value("sites_get_brief", args)).reports, []);
assert.equal((await workspace("report_history", { ...args, source: "search" })).history.length, 0);
await workspace("save_site", { ...site, revision: 2 });
console.log("PASS eight-source refresh, partial failure, daily deduplication, reviews, history, pagination and grant isolation");
