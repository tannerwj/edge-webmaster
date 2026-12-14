import assert from "node:assert/strict";
import { workspace, token } from "./site-client.mjs";
const site_url="https://links.example.com/";
const args={site_url};
await workspace("save_site",{ ...args,name:"Link map",profile:{} });
const writer=await token("write",undefined,{mode:"site",site_url,revision:1,providers:[]});
const reader=await token("read",{sites:[site_url]});
const other=await token("read",{sites:["https://other.example.com/"]});
const map="sites_link_map";
const trial="sites_simulate_links";
assert.ok((await other.call(map,args)).isError);
assert.ok((await reader.call(map,args)).isError);
const page=(path,links,extra={})=>({url:site_url+path,links,...extra});
const save=pages=>writer.value("sites_record_pages",{...args,pages});
await save([site_url]);
assert.ok((await reader.call(map,args)).isError);
const pages=[
  page("",["/catalog/","/blog/","/old","/plans?hidden=1","/private","/question","/alias","/outside-graph"],{revision:1}),
  page("catalog/",["/catalog/order","/catalog/choose"]),
  page("catalog/order",["/catalog/pricing"],{topic:"Plans"}),
  page("catalog/choose",["/catalog/pricing"]),
  page("catalog/pricing",["/catalog/"],{topic:"Plans",intent:5}),
  page("blog/",[],{topic:"Plans"}),
  page("blog/post",["/blog/reply"],{topic:"Plans",intent:5}),
  page("blog/reply",["/blog/post"]),
  page("old",[],{expectation:"gone"}),
  page("plans?hidden=1",[]),
  page("private",[],{expectation:"noindex"}),
  page("alias",[],{canonical:site_url+"catalog/"}),
  page("question",undefined),
];
await save(pages);
const read=async more=>reader.value(map,{...args,...more});
const data=await read({url:"/catalog/pricing",view:"required"});
assert.equal(data.stats.pages,9);
assert.equal(data.stats.reachable,7);
assert.equal(data.stats.unreached,2);
assert.equal(data.stats.high_intent_unreached,1);
assert.equal(data.stats.unchecked,1);
assert.equal(data.excluded_pages,4);
assert.equal(data.excluded_links,5);
assert.equal(data.total,1);
assert.equal(data.pages[0].dependents,3);
assert.equal(data.route.page.required_via,site_url+"catalog/");
assert.equal(data.route.page.depth,3);
assert.equal(data.route.suggestions[0].from,site_url+"blog/");
assert.doesNotMatch(JSON.stringify(data),/hidden=1|outside-graph|private/);
const part=await read({entry:"/catalog/",url:"/catalog/pricing",view:"all",limit:2});
assert.equal(part.stats.pages,4);
assert.equal(part.route.page.depth,2);
assert.equal(part.next,2);
assert.ok((await reader.call(map,{...args,entry:"/catalog/",url:"/blog/"})).isError);
assert.ok((await reader.call(map,{...args,url:"/private"})).isError);
const retire={action:"retire",from:"/catalog/"};
const plan={...args,version:data.version,changes:[retire]};
const simulation=await reader.value(trial,plan);
assert.equal(simulation.outcomes.lost,3);
const alt=await reader.value(trial,{...plan,changes:[retire,{action:"add",from:"/blog/",to:"/catalog/pricing"}],url:"/catalog/pricing"});
assert.equal(alt.outcomes.lost,2);
assert.equal(alt.route.page.depth,2);
assert.equal((await read({})).version,data.version);
assert.ok((await other.call(trial,plan)).isError);
const refreshed=await writer.value("sites_refresh",{...args,sources:["links"]});
assert.equal(refreshed.results[0].report.metrics.required,1);
const brief=await reader.value("sites_get_brief",args);
assert.ok(brief.opportunities.some(f=>f.kind==="link_required"));
assert.ok(brief.opportunities.some(f=>f.kind==="link_unreached" && f.url===site_url+"blog/post"));
await save([page("blog/",["/catalog/pricing","/blog/post"],{topic:"Plans",revision:1})]);
const stale=await reader.call(trial,plan);
assert.ok(stale.isError);
assert.match(stale.content[0].text,/inventory changed/);
assert.equal((await read({})).stats.reachable,9);
console.log("PASS directed navigation, exact directory, filtered inventory, alternate routes, dependency alerts, stale plans and site isolation");

const large="https://map-load.example.com/";
const path=i=>large+(i || "");
await workspace("save_site",{site_url:large,name:"Dense map",profile:{}});
for (let offset=0;offset<1500;offset+=100) {
  const records=Array.from({length:100},(_,i)=>({
    url:path(i+offset),links:Array.from({length:16},(_,j)=>path((i+offset+j+1)%1500)),intent:4,
  }));
  const result=await workspace("record_pages",{site_url:large,pages:records});
  assert.equal(result.saved,100);
}
const start=Date.now();
const dense=await workspace("link_map",{site_url:large,url:"/1499"});
assert.equal(dense.stats.reachable,1500);
assert.equal(dense.stats.links,24000);
assert.equal(dense.stats.required,0);
assert.equal(dense.route.page.depth,94);
assert.equal(dense.route.path.length,20);
const changed=await workspace("simulate_links",{site_url:large,version:dense.version,changes:[{action:"retire",from:"/1"}]});
assert.equal(changed.outcomes.lost,0);
assert.equal(changed.after.reachable,1499);
console.log("PASS 1,500 pages and 24,000 links, local route analysis and retirement in",Date.now()-start,"ms");
await workspace("record_pages",{site_url:large,pages:[path(1500)]});
await workspace("link_map",{site_url:large},400);
