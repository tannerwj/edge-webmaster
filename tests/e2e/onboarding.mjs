import assert from "node:assert/strict";
import { admin, base, cookie, token, workspace } from "./site-client.mjs";

const site_url = "https://setup.example.com/";
const site = { site_url };
const property = { site_url: "sc-domain:setup.example.com" };
const onboarding = { gsc:"domain", bing:true, ga4:"15", indexnow:true };
const access = { ...site, mode:"site", revision:1, onboarding };
const dashboard = async path => (await fetch(base + path, {headers:{cookie}})).json();
const failed = async (client, name, args, match) => {
  const result = await client.call(name,args);
  assert.equal(result.isError,true,name);
  assert.match(result.error?.message ?? result.content[0].text,match);
};
const grant = async (domain, settings) => {
  const site_url = "https://" + domain + ".example.com/";
  await workspace("save_site",{site_url,name:domain,profile:{}});
  return token("write",null,{site_url,mode:"site",revision:1,onboarding:settings});
};
const review = await token("write",null,{mode:"review"});
const profile = {question_style:"media",topics:["novel adaptations"]};
await review.value("sites_save_site",{...site,name:"Catalog",profile});
const book = await review.value("get_playbook",{...site,name:"site_onboarding"});
assert.equal(book.revision,2);
assert.match(book.instructions,/sites.propose_action/);
const reviewState = await review.value("sites_readiness",site);
assert.deepEqual(reviewState.can_setup,[]);
assert.equal(reviewState.can_link,false);
assert.equal(reviewState.integrations.find(i=>i.provider==="indexnow").setup.reason,"setup_grant_required");
await failed(review,"gsc_add_site",property,/one-website/);
const media = await review.value("sites_suggest_prompts",{...site,titles:["A Great Story"],year:2029});
assert.ok(media.suggestions.some(p=>p.question==="What is A Great Story based on?"));
assert.ok(media.suggestions.some(p=>p.question==="What novel adaptations are coming out in 2029?"));
for (const bad of [{scope:"read"},{mode:"review"},{onboarding:{ga4:"*"}},{onboarding:{cloudflare:true}},{onboarding:{gsc:true}},{onboarding:{}}])
  await admin("/api/tokens",{...access,scope:"write",name:"deny",...bad},400);
const legacy = await token("write",null,{...access,onboarding:undefined});
const writer = await token("write",null,access);
const competitor = await token("write",null,access);
const ready = () => writer.value("sites_readiness",site);
const before = await ready();
assert.deepEqual(before.can_setup.sort(),Object.keys(onboarding).sort());
assert.equal(before.can_link,false);
assert.equal(before.owner_setup.cloudflare.reason,"outside_grant");
assert.match(before.owner_setup.clarity.instructions,/Data Export/);
assert.equal((await legacy.value("sites_readiness",site)).integrations.length,1);
const catalog = await writer.value("search_tools",{access:"write",namespace:"ga4"});
assert.equal(catalog.total,2);
assert.ok(catalog.tools.every(t=>t.write && !t.destructive && !t.paid && t.inputSchema.required.includes("external_id")));
const listing = JSON.stringify(await writer.list());
assert.doesNotMatch(listing,/\b(submit_sitemap|delete_sitemap|run_approved|remove_site|submit_urls|list_properties)\(/);
assert.match(listing,/create_property\(/);
assert.match(await writer.execute("return gsc.submit_sitemap({})",true),/propose_action/);
await failed(writer,"sites_save_site",{...site,name:"Catalog",revision:1,profile,properties:{ga4:"321"}},/unrestricted/);
await failed(writer,"sites_get_context",{site_url:"https://sibling.example.com/"},/access/);

await admin("/api/connectors/bing-webmaster/configure",{api_key:"bing-setup"});
await admin("/api/connectors/google-search-console/configure",{client_id:"fixture",client_secret:"fixture"});
async function googleSignIn(code) {
  const state = new URL((await dashboard("/api/google/oauth-url")).url).searchParams.get("state");
  const callback = await fetch(base+"/auth/google/callback?"+new URLSearchParams({state,code}),{redirect:"manual"});
  assert.equal(callback.status,302);
}
await googleSignIn("last");
assert.match((await admin("/api/connectors/google-analytics/test",{})).detail_secondary,/Catalog · account ID 15/);
const initial = await ready();
assert.equal(initial.integrations.find(i=>i.provider==="gsc").setup.site_url,property.site_url);
assert.equal(initial.integrations.find(i=>i.provider==="ga4").setup.account_id,"15");
for (const site_url of ["sc-domain:example.com","sc-domain:www.setup.example.com",site.site_url])
  await failed(writer,"gsc_get_verification_proof",{site_url},/exact property/);
await failed(writer,"gsc_verify_site",property,/first/);
const added = await writer.value("gsc_add_site",property);
assert.equal(added.state,"unverified");
assert.deepEqual(await writer.value("gsc_add_site",property),added);
assert.equal((await writer.value("sites_get_context",site)).properties.gsc,undefined);
const script = 'const proof=await gsc.get_verification_proof('+JSON.stringify(property)+'); console.log(proof); return proof.name';
const proofResult = await writer.value("execute",{code:script});
assert.equal(proofResult.value,"setup.example.com");
assert.doesNotMatch(JSON.stringify(proofResult),/proof-fixture/);
await failed(competitor,"gsc_verify_site",property,/first/);
const checked = await writer.execute('const check=await gsc.verify_site('+JSON.stringify(property)+'); return {check, readiness:await sites.readiness('+JSON.stringify(site)+')}');
assert.equal(checked.check.linked,true);
assert.equal(checked.readiness.integrations.find(i=>i.provider==="gsc").state,"collect");
assert.equal((await writer.value("gsc_verify_site",property)).already_configured,true);
await failed(competitor,"gsc_get_verification_proof",property,/owner/);
assert.deepEqual((await competitor.value("sites_get_context",site)).properties,{});
const unavailable = (await competitor.value("sites_readiness",site)).integrations.find(i=>i.provider==="gsc");
assert.equal(unavailable.property,null);
assert.equal(unavailable.setup.owner_action_required,true);

await failed(writer,"gsc_publish_verification_txt",property,/explicitly authorize/);
const dns = await grant("dns",{gsc:"domain_cloudflare"});
const dnsProperty = {site_url:"sc-domain:dns.example.com",external_id:"dns-v1"};
await failed(dns,"gsc_publish_verification_txt",property,/exact property/);
await failed(dns,"gsc_publish_verification_txt",dnsProperty,/Zone Read and DNS Write/);
await admin("/api/connectors/cloudflare-ai-crawl/configure",{api_key:"dns-fixture"});
for (const created of [true,false]) {
  const published = await dns.value("gsc_publish_verification_txt",dnsProperty);
  assert.equal(published.created,created);
  assert.equal(published.name,"dns.example.com");
  assert.doesNotMatch(JSON.stringify(published),/proof-fixture|unrelated-private-txt/);
}
assert.equal((await dns.value("gsc_verify_site",{site_url:dnsProperty.site_url})).linked,true);
console.log("PASS explicit Cloudflare zone consent, TXT only, redaction and retry without duplicate records");

const pending = await grant("pending",{gsc:"domain"});
const pendingProperty = {site_url:"sc-domain:pending.example.com"};
await pending.value("gsc_get_verification_proof",pendingProperty);
for (let i=0;i<2;i++) {
  const result=await pending.value("gsc_verify_site",pendingProperty);
  assert.equal(result.state,"pending_dns");
  assert.doesNotMatch(JSON.stringify(result),/private diagnostic|proof-fixture/);
}
assert.deepEqual((await pending.value("sites_get_context",{site_url:"https://pending.example.com/"})).properties,{});
const denied = await grant("denied",{gsc:"domain"});
await failed(denied,"gsc_get_verification_proof",{site_url:"sc-domain:denied.example.com"},/siteverification.verify_only/);
const prefix = await grant("prefix",{gsc:"prefix"});
const url = {site_url:"https://prefix.example.com/"};
assert.equal((await prefix.value("gsc_get_verification_proof",url)).file_name,"googleabc123.html");
assert.equal((await prefix.value("gsc_verify_site",url)).linked,true);
console.log("PASS onboarding consent isolation, exact scope, proof redaction, DNS wait, API permissions and file verification");

await failed(writer,"bing_add_site",{site_url:"https://example.com/"},/exact/);
const bing=await writer.value("bing_add_site",site);
assert.match(bing.meta_tag,/msvalidate.01/);
assert.deepEqual(await writer.value("bing_add_site",site),bing);
assert.equal((await writer.value("bing_verify_site",site)).linked,true);
assert.equal((await writer.value("bing_verify_site",site)).verified,true);

const create = {external_id:"catalog-property",account_id:"15",display_name:"Catalog",time_zone:"America/Denver",currency_code:"USD"};
const stream = {...site,external_id:"catalog-web",property_id:"643",display_name:"Web"};
await failed(writer,"ga4_create_property",{...create,account_id:"12"},/approved/);
await failed(writer,"ga4_create_web_stream",stream,/created by this grant/);
await failed(writer,"ga4_create_property",{...create,display_name:"Other"},/already exists/);
await failed(writer,"ga4_create_property",{...create,display_name:"Forbidden"},/Analytics Admin access/);
const responses = await Promise.all([1,2,3].map(()=>writer.call("ga4_create_property",create)));
assert.equal(responses.filter(r=>r.structuredContent?.created).length,1);
assert.equal((await writer.value("ga4_create_property",create)).created,false);
await failed(competitor,"ga4_create_property",create,/uncertain/);
await failed(writer,"ga4_create_property",{...create,currency_code:"EUR"},/different request/);
await failed(writer,"ga4_create_web_stream",{...stream,site_url:"https://example.com/"},/exact/);
await failed(writer,"ga4_create_web_stream",{...stream,property_id:"999"},/created by this grant/);
assert.equal((await ready()).integrations.find(i=>i.provider==="ga4").setup.property_id,"643");
const result=await writer.value("ga4_create_web_stream",stream);
assert.equal(result.measurement_id,"G-CATALOG");
assert.equal(result.linked,true);
assert.equal((await writer.value("ga4_create_web_stream",stream)).created,false);
const interrupted=await grant("uncertain",{ga4:"15"});
for (let i=0;i<2;i++) await failed(interrupted,"ga4_create_property",{...create,display_name:"Interrupted"},/uncertain/);

const files = await Promise.all([1,2,3].map(()=>writer.value("indexnow_prepare_site",site)));
assert.equal(new Set(files.map(f=>f.key)).size,1);
const file = files[0];
assert.equal(file.file_name,file.file_contents+".txt");
await failed(writer,"indexnow_verify_site",{...site,api_key:"not-the-same-key"},/prepared|prepare_site/);
assert.equal((await writer.value("indexnow_verify_site",{...site,api_key:file.key})).linked,true);
assert.equal((await writer.value("indexnow_prepare_site",site)).key,undefined);
const custom = await grant("key",{indexnow:true});
const customKey = {site_url:"https://key.example.com/",api_key:"already-published"};
assert.equal((await custom.value("indexnow_prepare_site",customKey)).file_contents,customKey.api_key);
assert.equal((await custom.value("indexnow_verify_site",customKey)).verified,true);
const wrong = await grant("wrong",{indexnow:true});
const wrongSite={site_url:"https://wrong.example.com/"};
const wrongKey = await wrong.value("indexnow_prepare_site",wrongSite);
await failed(wrong,"indexnow_verify_site",{...wrongSite,api_key:wrongKey.key},/Host the/);
assert.equal((await wrong.value("sites_readiness",wrongSite)).integrations.find(i=>i.provider==="indexnow").state,"connect");
console.log("PASS Bing proof, one GA4 property and stream, safe retries, ambiguous outcome protection and IndexNow key hosting");

const linked = await writer.value("sites_get_context",site);
assert.equal(linked.revision,5);
assert.deepEqual(linked.properties,{gsc:property.site_url,ga4:"643",bing:site_url,indexnow:site_url});
assert.deepEqual((await legacy.value("sites_get_context",site)).properties,{});
const discovered = await writer.value("sites_discover",{});
assert.equal(discovered.candidates[0].matches.filter(m=>m.suggested).length,4);
assert.doesNotMatch(JSON.stringify(discovered),/proof-fixture|AuthenticationCode|bing-setup/);
const checkState = async state => {
  const items = (await ready()).integrations.filter(i=>Object.hasOwn(onboarding,i.provider));
  assert.equal(items.length,4);
  assert.ok(items.every(i=>i.state===state),JSON.stringify(items));
};
await checkState("collect");
for (const operation of ["gsc_submit_sitemap","bing_submit_sitemap","bing_submit_urls"]) {
  const urls=[site_url+(operation.endsWith("_urls")?"article":"sitemap.xml")];
  const data={...site,operation,urls,external_id:"launch-"+operation,reason:"Published"};
  const {action,review_path}=await writer.value("sites_propose_action",data);
  assert.equal(action.status,"pending");
  assert.equal((await writer.value("sites_propose_action",data)).created,false);
  assert.ok(review_path.endsWith(action.id));
  await failed(writer,"sites_send_action",{...site,id:action.id},/unavailable/);
  const decision=await workspace("send_action",{...site,id:action.id,digest:action.digest,confirm:"setup.example.com"});
  assert.equal(decision.status,"succeeded");
  if (operation === "bing_submit_urls") assert.match(decision.receipt,/accepted 1 URL.*1 daily and 20 monthly/);
}
const refreshed = await writer.value("sites_refresh",{...site,sources:["search","analytics","bing","indexnow"]});
assert.deepEqual(refreshed.results.filter(r=>r.error),[]);
await checkState("observed");
const direct = await token("write",{gsc:[property.site_url]});
const removal = (await direct.value("search_tools",{query:"gsc.delete_sitemap"})).tools[0];
assert.ok(removal.write && removal.destructive && !removal.paid);
const old = site_url + "old-sitemap.xml";
assert.equal((await direct.value("gsc_delete_sitemap",{...property,sitemap_url:old})).removed,old);
await workspace("save_site",{...site,name:"Catalog",profile,revision:linked.revision,properties:{ga4:"888"}});
assert.deepEqual((await writer.value("sites_get_context",site)).properties,{});
await failed(writer,"ga4_create_web_stream",stream,/owner/);
assert.equal((await writer.value("sites_discover",{})).candidates[0].matches.length,0);
const change = await grant("change",{gsc:"domain"});
const changeProperty = {site_url:"sc-domain:change.example.com"};
await change.value("gsc_get_verification_proof",changeProperty);
await googleSignIn("rotated");
await failed(change,"gsc_verify_site",changeProperty,/connection changed/);
assert.deepEqual((await change.value("sites_get_context",{site_url:"https://change.example.com/"})).properties,{});
console.log("PASS connection changes, four new links, no grant expansion, owner-reviewed submissions, first refresh and revocation on remap");
