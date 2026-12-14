import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { workspace,token } from "./site-client.mjs";

const sites=Array.from({length:55},(_,i)=>"https://zz-"+String(i).padStart(2,"0")+".example.com/");
const reader=await token("read",{sites});
for (const site_url of sites) await workspace("save_site",{site_url,name:"Test site",properties:{},profile:{}});
const high=sites[45];
await workspace("create_task",{site_url:high,title:"Time-sensitive review",priority:99,
  request:"Check today's observation.",acceptance:"Cite its original source.",external_id:"fifty"});
const start=Date.now();
const first=await reader.execute("return sites.inbox({limit:3});");
const elapsed=Date.now()-start;
assert.equal(first.scanned,50);
assert.equal(first.total,51);
assert.equal(first.next,3);
assert.equal(first.next_after,sites[49]);
assert.equal(first.items[0].site_url,high);
const last=await reader.value("sites_inbox",{after:first.next_after});
assert.equal(last.scanned,5);
assert.equal(last.next_after,null);
assert.deepEqual(last.sites,sites.slice(50));
console.log("PASS first 50 of 55 permitted websites, priority beyond the first portfolio page, local sandbox inbox "+elapsed+" ms");

const guide=readFileSync(new URL("../../docs/daily-review.md",import.meta.url),"utf8");
const code=guide.split("```js\n")[1].split("\n```")[0];
const lastSite=sites.at(-1);
await workspace("create_task",{site_url:lastSite,title:"Review after the first group",priority:98,
  request:"Review marked evidence.",acceptance:"Check source.",external_id:"last"});
const report=await reader.execute(code);
assert.equal(report.scanned,55);
assert.equal(report.remaining_after,null);
assert.equal(report.decisions,0);
assert.equal(report.top.length,3);
assert.equal(report.top[0].item.site_url,high);
assert.equal(report.top[1].item.site_url,lastSite);
assert.equal(report.top[2].item.kind,"setup");
assert.ok(report.top.every(r=>r.next_since && Array.isArray(r.stale)));
const narrow=await token("read",{sites:[lastSite]});
const single=await narrow.execute(code);
assert.equal(single.scanned,1);
assert.equal(single.top[0].item.site_url,lastSite);
assert.ok(single.top.every(r=>r.item.site_url===lastSite));
console.log("PASS published portfolio review runs verbatim across two groups of sites and a single-host grant");
