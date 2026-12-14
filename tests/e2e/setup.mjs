import assert from "node:assert/strict";
import { token,workspace } from "./site-client.mjs";

const a="https://z-setup.example.com/";
const b="https://z-setup-two.example.com/";
const existing="https://inbox.example.com/";
const before=await workspace("get_context",{site_url:existing});
const draft={sites:[
  {name:"Omit",site_url:existing,pages:["/never"]},
  {name:"First",site_url:a,profile:{market:"Utah",competitors:["Other"]},
    properties:{ga4:"properties/42",gsc:"sc-domain:example.com"},pages:["/","/maps",a+"maps"],
    questions:["First question?",{question:"Second question?",intent:5,market:"US"}]},
  {name:"Second",site_url:b,pages:["/"],questions:["A question?"]},
]};
const writer=await token("write");
const reader=await token("read");
const blocked=[await token("write",{sites:[]}),await token("write",null,{mode:"review"}),
  await token("write",null,{mode:"site",site_url:existing,revision:before.revision})];
for(const actor of blocked) {
  const catalog=(await actor.list()).tools.map(t=>t.name);
  for (const op of ["sites_plan_setup","sites_apply_setup"]) assert.ok(!catalog.includes(op));
  assert.match(await actor.execute("return sites.plan_setup("+JSON.stringify(draft)+")",true),/Unknown or unconfigured/);
}
const plan=await reader.execute("return sites.plan_setup("+JSON.stringify(draft)+")");
assert.deepEqual(plan.skip,[existing]);
assert.equal(plan.create.length,2);
assert.equal(plan.create[0].pages.length,2);
assert.equal(plan.create[0].properties.ga4,"42");
const commit={...draft,version:plan.version,confirm:true};
await reader.call("sites_apply_setup",commit,403);
await workspace("apply_setup",{...commit,confirm:false},400);
await workspace("apply_setup",{...commit,sites:commit.sites.slice(0,2)},400);
await workspace("plan_setup",{...draft,api_key:"must reject"},400);
await workspace("plan_setup",{sites:[...draft.sites,{name:"Bad",site_url:"bad.example.com",properties:{clarity:"bad"}}]},400);
await workspace("get_context",{site_url:a},400);
const race=await Promise.all([1,2].map(()=>writer.call("sites_apply_setup",commit)));
const ok=race.filter(r=>!r.isError);
assert.equal(ok.length,1);
assert.deepEqual(ok[0].structuredContent.created,[a,b]);
assert.deepEqual(await workspace("get_context",{site_url:existing}),before);
const again=await workspace("plan_setup",draft);
assert.equal(again.create.length,0);
assert.equal(again.skip.length,3);
assert.equal((await workspace("apply_setup",{...commit,version:again.version})).created.length,0);
assert.equal((await workspace("get_context",{site_url:a})).profile.market,"Utah");
const page=await workspace("get_page",{site_url:a,url:a+"maps"});
assert.equal(page.inventory.expectation,"index");
assert.equal(page.inventory.links_known,0);
assert.equal(page.inventory.revision,1);
const questions=(await workspace("list_prompts",{site_url:a})).prompts;
assert.equal(questions.length,2);
assert.equal(questions.find(q=>q.market==="US").intent,5);
assert.equal((await workspace("list_prompts",{site_url:b})).prompts.length,1);

const make=(first,second)=>({sites:[first,second].map(s=>({site_url:"z-race-"+s+".example.com",name:s,pages:["/"]}))});
const overlap=[make("one","shared"),make("two","shared")];
const ready=await Promise.all(overlap.map(async x=>({...x,version:(await workspace("plan_setup",x)).version,confirm:true})));
const results=await Promise.all(ready.map(p=>writer.call("sites_apply_setup",p)));
assert.equal(results.filter(r=>!r.isError).length,1);
const loser=results.findIndex(r=>r.isError);
await workspace("get_context",{site_url:overlap[loser].sites[0].site_url},400);
console.log("PASS multi-site import, agent scope, confirmation, atomic overlapping batches, existing hosts, public URLs and questions");
