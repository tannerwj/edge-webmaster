import assert from "node:assert/strict";

const base = process.env.BASE;
const login = await fetch(base + "/api/login", { method: "POST", body: JSON.stringify({ token: process.env.SETUP_TOKEN }) });
assert.equal(login.status, 200);
const cookie = login.headers.get("set-cookie").split(";")[0];
const admin = (path, payload, method = "POST") => fetch(base + path, {
  method, headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(payload),
});
assert.equal((await admin("/api/connectors/bing-webmaster/configure", { api_key: "bing-fixture" })).status, 200);
const issued = await admin("/api/tokens", { name: "provisioning probe", scope: "write" });
assert.equal(issued.status, 200);
const { token, record } = await issued.json();
const rpc = async (method, params) => {
  const response = await fetch(base + "/mcp", { method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  assert.equal(response.status, 200);
  const { result } = await response.json();
  assert.ok(result && !result.isError, result?.content?.[0]?.text);
  return result;
};
const call = async (name, args) => (await rpc("tools/call", { name, arguments: args })).structuredContent;
const names = async () => (await rpc("tools/list")).tools.map(tool => tool.name);
const site = "https://new.example.com/";
const domain = { site_url: "sc-domain:new.example.com" };
assert.deepEqual(await call("gsc_get_verification_proof", domain), { type: "TXT", name: "new.example.com", value: "google-site-verification=fixture" });
assert.equal((await call("gsc_add_site", domain)).added, true);
assert.equal((await call("gsc_verify_site", domain)).verified, true);
assert.match((await call("bing_add_site", { site_url: site })).meta_tag, /msvalidate.01/);
assert.equal((await call("bing_verify_site", { site_url: site })).verified, true);
assert.equal((await call("bing_submit_sitemap", { site_url: site, sitemap_url: site + "sitemap.xml" })).submitted, site + "sitemap.xml");
const property = { account_id: "12", display_name: "New site", time_zone: "America/Denver", currency_code: "USD" };
assert.equal((await call("ga4_create_property", { ...property, display_name: "Existing site" })).created, false);
assert.equal((await call("ga4_create_property", property)).property.name, "properties/43");
assert.equal((await call("ga4_create_web_stream", { property_id: "43", site_url: site, display_name: "Web" })).measurement_id, "G-FIXTURE");
assert.ok((await names()).includes("indexnow_prepare_site"));
assert.ok(!(await names()).includes("indexnow_submit_urls"));
const proof = await call("indexnow_prepare_site", { site_url: site });
assert.equal(proof.file_contents + ".txt", proof.file_name);
assert.equal((await call("indexnow_verify_site", { site_url: site, api_key: proof.key })).ok, true);
assert.ok((await names()).includes("indexnow_submit_urls"));
await call("indexnow_submit_urls", { site_url: site, urls: [site + "article"] });
assert.equal((await admin("/api/tokens/" + record.id, undefined, "DELETE")).status, 200);
console.log("PASS MCP onboarding for Search Console, Bing, GA4 and IndexNow");
