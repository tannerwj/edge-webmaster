import assert from "node:assert/strict";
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
