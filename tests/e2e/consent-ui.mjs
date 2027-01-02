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
const register = () => fetch(server.registration_endpoint, {
  method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({redirect_uris:[redirect],client_name:"Library assistant",token_endpoint_auth_method:"none"}),
}).then(r=>r.json());
const {client_id} = await register();
const browser = await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
  const page = await browser.newPage({viewport:{width:375,height:812},colorScheme:"light"});
  page.setDefaultTimeout(8000);
  await page.context().addCookies([{name:"ew_setup",value:cookie.slice("ew_setup=".length),url:base}]);
  const website = page.getByRole("combobox",{name:"Website",exact:true});
  const role = page.getByRole("combobox",{name:"Agent access"});
  const accounts = page.getByRole("combobox",{name:"Google Analytics account"});
  const allow = page.getByRole("button",{name:"Allow access"});
  async function connect(scope, client_id_override=client_id) {
    const verifier = randomBytes(32).toString("base64url");
    const code_challenge = createHash("sha256").update(verifier).digest("base64url");
    const params = new URLSearchParams({client_id:client_id_override,redirect_uri:redirect,code_challenge,code_challenge_method:"S256",
      response_type:"code",resource:base+"/mcp",state:"browser",...(scope && {scope})});
    const res = await page.goto(server.authorization_endpoint+"?"+params);
    assert.equal(res.status(),200);
    await website.selectOption("1|"+site_url);
    return verifier;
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
  await connect();
  await website.selectOption("new");
  await page.getByLabel("Connection label").fill("Muse books");
  await page.getByLabel("New website domain").fill("editor.example.com");
  await accounts.selectOption("15");
  await Promise.all([page.waitForURL(redirect+"*"),allow.click()]);
  const single = (await dashboard("/api/agent-connections")).items.find(item=>item.clientId===client_id);
  assert.deepEqual(single.metadata.grants.sites,["https://editor.example.com/"]);
  assert.equal(single.metadata.onboarding.ga4,"15");
  assert.equal(single.assignment.label,"Muse books");
  assert.equal(single.lastUsedAt,null);
  const report = await register();
  const verifier = await connect("read",report.client_id);
  await website.selectOption("direct");
  await Promise.all([page.waitForURL(redirect+"*"),allow.click()]);
  const issued = await fetch(server.token_endpoint,{method:"POST",body:new URLSearchParams({
    grant_type:"authorization_code",code:new URL(page.url()).searchParams.get("code"),client_id:report.client_id,
    redirect_uri:redirect,code_verifier:verifier,resource:base+"/mcp"
  })}).then(r=>r.json());
  const rpc = (method,params={}) => fetch(base+"/mcp",{method:"POST",
    headers:{authorization:"Bearer "+issued.access_token,"content-type":"application/json"},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})}).then(r=>r.json());
  await rpc("initialize");
  const used = (await rpc("tools/call",{name:"search_tools",arguments:{limit:1}})).result.structuredContent.connection_code;
  await connect(undefined,(await register()).client_id);
  await website.selectOption("multiple");
  await page.getByRole("checkbox",{name:"library.example.com",exact:true}).check();
  await page.getByLabel("New domains").fill("muse-one.example.com\nmuse-two.example.com");
  await accounts.selectOption("19");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if (process.env.PREVIEW_DIR) await page.screenshot({path:process.env.PREVIEW_DIR+"/several.png",fullPage:true});
  await Promise.all([page.waitForURL(redirect+"*"),allow.click()]);
  const several = (await dashboard("/api/agent-connections")).items.find(item=>item.assignment?.websites.length===3);
  assert.deepEqual(several.assignment.websites.map(p=>p.grants.sites[0]),[site_url,"https://muse-one.example.com/","https://muse-two.example.com/"]);
  assert.ok(several.assignment.websites.every(p=>p.onboarding.ga4==="19"));
  await page.goto(base+"/tokens");
  const rows = page.locator(".grant-list > li");
  await rows.nth(2).waitFor();
  assert.equal(await rows.count(),3);
  assert.ok((await rows.first().textContent()).includes(used));
  assert.match(await rows.first().textContent(),/search_tools/);
  const search = page.getByLabel("Find connections");
  await search.fill(single.connectionCode);
  assert.equal(await rows.count(),1);
  assert.match(await rows.first().textContent(),/Muse books/);
  await search.fill("");
  await page.getByLabel("Sort connections").selectOption("least");
  assert.ok((await rows.last().textContent()).includes(used));
  const wide = rows.filter({hasText:"Direct tools"});
  await wide.getByRole("button",{name:"Rename"}).click();
  await wide.getByLabel("Connection label").fill("Muse reports");
  await wide.getByRole("button",{name:"Save label"}).click();
  await wide.getByText("Muse reports",{exact:true}).waitFor();
  await search.fill("muse-one.example.com");
  assert.equal(await rows.count(),1);
  await search.fill("");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if (process.env.PREVIEW_DIR) {
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:process.env.PREVIEW_DIR+"/grants-phone.png",fullPage:true});
    await page.setViewportSize({width:1200,height:1400});
    await page.screenshot({path:process.env.PREVIEW_DIR+"/grants.png",fullPage:true});
    await page.setViewportSize({width:375,height:812});
  }
  const connection = rows.filter({hasText:several.connectionCode});
  const button = name => connection.getByRole("button",{name,exact:true});
  await button("Manage websites").click();
  await connection.getByLabel("Connection label").fill("Muse editorial");
  await button("Save label").click();
  await connection.getByText("Connection label saved.").waitFor();
  await button("Add website").click();
  await connection.getByLabel("Website",{exact:true}).selectOption("new");
  await connection.getByLabel("New website domain").fill("added.example.com");
  await connection.getByRole("combobox",{name:"Google Analytics account"}).selectOption("15");
  assert.equal(await connection.getByLabel("New website domain").inputValue(),"added.example.com");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if (process.env.PREVIEW_DIR) await page.screenshot({path:process.env.PREVIEW_DIR+"/edit.png",fullPage:true});
  await button("Save access").click();
  await button("Edit added.example.com").click();
  await connection.getByLabel("Website permissions").selectOption("read");
  await button("Save access").click();
  await button("Remove muse-two.example.com").click();
  await button("Remove access").click();
  await connection.getByText(/Access updated/).waitFor();
  await page.reload();
  await button("Manage websites").waitFor();
  await page.getByRole("button",{name:"Refresh connections"}).click();
  await page.getByRole("button",{name:"Refresh connections"}).waitFor();
  await button("Manage websites").waitFor();
  assert.doesNotMatch(await connection.textContent(),/muse-two/);
  const edited = (await dashboard("/api/agent-connections")).items.find(item=>item.id===several.id);
  assert.equal(edited.assignment.version,5);
  assert.equal(edited.assignment.label,"Muse editorial");
  assert.equal(edited.assignment.websites.find(p=>p.grants.sites[0].includes("added")).scope,"read");
  assert.equal(edited.assignment.websites.length,3);
  await button("Revoke").click();
  await button("Cancel").click();
  await button("Revoke").click();
  await button("Confirm revoke").click();
  await connection.waitFor({state:"detached"});
  assert.equal(await rows.count(),2);
  assert.ok((await dashboard("/api/agent-connections")).items.some(i=>i.id===single.id));
  console.log("PASS distinguish duplicate OAuth grants by label, code and website, cancel revocation and revoke just one");
  await page.getByText("Automation tokens",{exact:true}).click();
  await page.getByLabel("Token name").fill("Portfolio reader");
  await page.getByRole("combobox",{name:"Permissions",exact:true}).selectOption("read");
  await website.selectOption("new");
  await page.getByLabel("New website domain").fill("token-site.example.com");
  await page.getByRole("button",{name:"Add another website"}).click();
  await website.nth(1).selectOption(site_url);
  await page.getByRole("button",{name:"Create token",exact:true}).click();
  const token = page.getByRole("listitem").filter({hasText:"Portfolio reader"});
  await token.getByText("token-site.example.com",{exact:true}).waitFor();
  await token.getByText("library.example.com",{exact:true}).waitFor();
  await token.getByRole("button",{name:"Manage websites"}).click();
  await token.getByRole("button",{name:"Add website"}).click();
  assert.deepEqual(await token.getByLabel("Website permissions").locator("option").allTextContents(),["Read only"]);
  await token.getByLabel("Website",{exact:true}).selectOption("https://editor.example.com/");
  await token.getByRole("button",{name:"Save access"}).click();
  await token.getByText("editor.example.com",{exact:true}).waitFor();
  await token.getByRole("button",{name:"Revoke Portfolio reader"}).click();
  await token.waitFor({state:"detached"});
  console.log("PASS Chrome multi-website read token creation and administrator edits within original scope");
  console.log("PASS Chrome multi-website OAuth, new domain, adding and removing domains and editing site roles without reconnecting");
  console.log("PASS Chrome website consent, GA4 names and IDs, pagination, partial list, read-only, custom and default managed approval");
} finally {
  await browser.close();
}
