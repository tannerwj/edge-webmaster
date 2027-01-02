import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { chromium } from "playwright-core";
import { base, cookie, workspace } from "./site-client.mjs";

const site_url = "https://library.example.com/";
await workspace("save_site", {site_url,name:"Library",profile:{},properties:{
  gsc:"sc-domain:example.com",bing:site_url,indexnow:site_url,
}});
const headers = { cookie };
const dashboard = path => fetch(base+path,{headers}).then(r=>r.json());
async function signIn(code) {
  const state = new URL((await dashboard("/api/google/oauth-url")).url).searchParams.get("state");
  const response = await fetch(base+"/auth/google/callback?"+new URLSearchParams({state,code}),{redirect:"manual"});
  assert.equal(response.status,302);
}
const server = await dashboard("/.well-known/oauth-authorization-server");
const redirect = base+"/health";
const {client_id} = await fetch(server.registration_endpoint, {
  method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({redirect_uris:[redirect],client_name:"Library assistant",token_endpoint_auth_method:"none"}),
}).then(r=>r.json());
const browser = await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
  const page = await browser.newPage({viewport:{width:375,height:812},colorScheme:"light"});
  page.setDefaultTimeout(8000);
  await page.context().addCookies([{name:"ew_setup",value:cookie.slice("ew_setup=".length),url:base}]);
  const website = page.getByRole("combobox",{name:"Website",exact:true});
  const role = page.getByRole("combobox",{name:"Agent access"});
  const accounts = page.getByRole("combobox",{name:"Google Analytics account"});
  const allow = page.getByRole("button",{name:"Allow access"});
  async function connect(scope) {
    const code_challenge = createHash("sha256").update(randomBytes(32)).digest("base64url");
    const params = new URLSearchParams({client_id,redirect_uri:redirect,code_challenge,code_challenge_method:"S256",
      response_type:"code",resource:base+"/mcp",state:"browser",...(scope && {scope})});
    const res = await page.goto(server.authorization_endpoint+"?"+params);
    assert.equal(res.status(),200);
    await website.selectOption("1|"+site_url);
  }
  await connect("read");
  assert.equal(await role.count(),0);
  assert.equal(await accounts.count(),0);
  await connect();
  assert.equal(await role.inputValue(),"managed");
  assert.equal(await accounts.inputValue(),"15");
  assert.equal(await accounts.locator("option:checked").innerText(),"Catalog · 15");
  assert.equal(await page.getByText(/without further approval/).isVisible(),true);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if (process.env.PREVIEW_DIR) await page.screenshot({path:process.env.PREVIEW_DIR+"/manage.png",fullPage:true});
  await role.selectOption("review");
  assert.ok(await page.getByText(/You review every sitemap/).isVisible());
  await role.selectOption("custom");
  assert.equal(await page.getByRole("checkbox").count(),0);
  assert.equal(await accounts.inputValue(),"");
  await role.selectOption("read");
  assert.equal(await accounts.count(),0);
  await website.selectOption("direct");
  assert.equal(await page.getByLabel("Workspace permissions").inputValue(),"read");
  await signIn("partial");
  const partial = await dashboard("/api/google/analytics-accounts");
  assert.deepEqual(partial.accounts,[]);
  assert.match(partial.notice,/Couldn’t list/);
  await signIn("multiple");
  await connect("read write");
  assert.deepEqual(await accounts.locator("option").allTextContents(),["Choose an account…","Catalog <Main> · 15","Studio & Main · 19","Skip GA4"]);
  assert.equal(await allow.count(),0);
  await accounts.selectOption("19");
  assert.ok(await allow.isVisible());
  await Promise.all([page.waitForURL(redirect+"*"),allow.click()]);
  assert.ok(new URL(page.url()).searchParams.get("code"));
  const {items} = await dashboard("/api/agent-connections");
  const approval = items.find(item=>item.clientId===client_id);
  assert.equal(approval.metadata.submissions,"all");
  assert.deepEqual(approval.metadata.onboarding,{ga4:"19"});
  assert.deepEqual(approval.metadata.grants.bing,[site_url]);
  await fetch(base+"/api/agent-connections?id="+approval.id,{headers,method:"DELETE"});
  console.log("PASS Chrome website consent, GA4 names and IDs, pagination, partial list, read-only, custom and default managed approval");
} finally {
  await browser.close();
}
