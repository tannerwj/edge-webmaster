import assert from "node:assert/strict";
import { admin, base, cookie, token, workspace } from "./site-client.mjs";

const root = name => "https://" + name + ".example.org/";
const a = root("alpha"), b = root("beta"), c = root("charlie"), d = root("delta"), hidden = root("hidden");
const properties = {gsc:"sc-domain:example.org",ga4:"888"};
const mode = "site";
for (const site_url of [a,b,hidden]) await workspace("save_site",{site_url,name:new URL(site_url).hostname,properties,profile:{}});
const create = (site_url, scope = "write") => ({site_url,revision:0,scope,...scope==="write" && {preset:"managed",analytics_account:"15"}});
const keep = site_url => ({site_url,keep:true});
const change = (agent,version,websites,headers={cookie}) => fetch(base+"/api/tokens/"+agent.record.id,{
  method:"PATCH",headers:{"content-type":"application/json",...headers},body:JSON.stringify({version,websites}),
});
const listed = async agent => (await agent.value("sites_list_sites",{})).sites;
const fail = async (agent,name,args,expected) => {
  const result = await agent.call(name,args);
  assert.equal(result.isError,true,name);
  assert.match(result.error?.message ?? result.content[0].text,expected);
};
const alpha = {site_url:a,revision:1,scope:"write",preset:"managed",analytics_account:"15"};
const beta = {site_url:b,revision:1,scope:"read",providers:[]};
for (const websites of [[],[create(a)],[create(c),create("charlie.example.org")],[{...alpha,revision:99}],
  [create("*.example.org")],[create(a+"bad")],[create("http://bad.example.org")],[keep(a)],
  [create(c),{...beta,scope:"read",submissions:"all"}],[{...beta,grants:{sites:[hidden]}}]]) {
  await admin("/api/tokens",{mode,scope:"write",websites},400);
}
const group = await token("write",null,{mode,websites:[alpha,beta,create("charlie.example.org")]});
assert.equal(group.record.assignment.version,1);
const all = await listed(group);
assert.deepEqual(all.map(s=>s.site_url),[a,b,c]);
assert.deepEqual(all.map(s=>s.properties),[properties,{},{}]);
assert.deepEqual(all.map(s=>s.access),["write","read","write"]);
assert.equal(all[2].name,"charlie.example.org");
const portfolio = await group.value("sites_portfolio",{});
assert.deepEqual(portfolio.sites.map(s=>s.site_url).sort(),[a,b,c]);
assert.equal((await group.value("sites_inbox",{})).scanned,3);
const discovery = await group.value("sites_discover",{});
assert.deepEqual(discovery.candidates.map(s=>s.matches.length),[2,0,0]);
const bySite = site_url => group.value("sites_readiness",{site_url});
assert.ok((await bySite(a)).can_submit.includes("gsc_submit_sitemap"));
assert.equal((await bySite(b)).can_collect,false);
assert.deepEqual((await bySite(b)).can_setup,[]);
assert.equal((await bySite(c)).integrations.find(i=>i.provider==="ga4").setup.account_id,"15");
const allowed = await group.execute("return sites.list_sites({});");
assert.deepEqual(allowed.sites.map(s=>s.site_url),[a,b,c]);
const schema = (await group.value("search_tools",{query:"ga4.create_property"})).tools[0].inputSchema;
assert.ok(schema.required.includes("site_url"));
await fail(group,"ga4_create_property",{account_id:"15"},/Site|site_url/);
await fail(group,"ga4_create_property",{site_url:a,account_id:"15"},/Manage this site/);
await fail(group,"sites_setup_monitors",{site_url:b},/read-only/);
await fail(group,"sites_get_context",{site_url:hidden},/access/);
await fail(group,"sites_save_site",{site_url:d,name:"Other",profile:{}},/access/);
assert.match(await group.execute("return sites.setup_monitors({site_url:'"+b+"'});",true),/read-only/);
assert.deepEqual((await group.value("sites_setup_monitors",{site_url:a})).created.sort(),["analytics","search","speed"]);
assert.deepEqual((await group.value("sites_setup_monitors",{site_url:c})).created,["speed"]);
const proposal = {site_url:a,operation:"gsc_submit_sitemap",reason:"Updated inventory",external_id:"multi",urls:[a+"index.xml"]};
const pending = (await group.value("sites_propose_action",proposal)).action;
assert.equal(pending.status,"pending");
const narrowed = [keep(b),keep(c),create(d)];
assert.ok([401,403].includes((await change(group,1,narrowed,{})).status));
const responses = await Promise.all([1,2].map(()=>change(group,1,narrowed)));
assert.deepEqual(responses.map(r=>r.status).sort((a,b)=>a-b),[200,400]);
assert.equal((await responses.find(r=>r.status===200).json()).version,2);
assert.deepEqual((await listed(group)).map(s=>s.site_url),[b,c,d]);
await fail(group,"sites_get_context",{site_url:a},/access/);
assert.equal((await workspace("get_action",{site_url:a,id:pending.id})).status,"withdrawn");
const unsaved = root("late");
assert.equal((await change(group,1,[keep(b),create(unsaved)])).status,400);
assert.equal((await change(group,2,[])).status,400);
const readOnly = await token("read",null,{mode,websites:[create(unsaved,"read")]});
assert.equal((await change(readOnly,0,[keep(unsaved),alpha])).status,400);
assert.deepEqual((await listed(readOnly)).map(s=>s.site_url),[unsaved]);
const edited = await change(group,2,[keep(c),{site_url:b,revision:1,scope:"write",preset:"review"}]);
assert.equal(edited.status,200);
assert.deepEqual((await bySite(b)).can_submit,[]);
assert.equal((await bySite(b)).can_collect,true);
await fail(group,"sites_submit_action",{...proposal,site_url:b,urls:[b+"index.xml"]},/needs owner review/);
assert.deepEqual((await group.value("sites_get_context",{site_url:b})).properties,properties);
assert.deepEqual((await group.value("sites_get_context",{site_url:c})).properties,{});
const listing = await fetch(base+"/api/tokens",{headers:{cookie}}).then(r=>r.json());
assert.equal(listing.tokens.find(t=>t.id===group.record.id).assignment.version,3);
assert.equal((await fetch(base+"/api/tokens/"+group.record.id,{headers:{cookie},method:"DELETE"})).status,200);
assert.equal((await change(group,3,[keep(c)])).status,404);
console.log("PASS new and multiple websites, per-site pins, stale writes, live narrowing, pending withdrawal, review-only and read-only grants");
