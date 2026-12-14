import assert from "node:assert/strict";
import { workspace,token } from "./site-client.mjs";

const site_url="https://build.example.com/";
const args={site_url};
const now=Math.floor(Date.now()/1000);
const url=site_url+"plans";
const proof="Versioned price table for a team of five";
await workspace("save_site",{ ...args,name:"Bench",properties:{},profile:{} });
const who={mode:"site",site_url,revision:1,providers:[]};
const writer=await token("write",undefined,who);
const reader=await token("read",undefined,who);
const other=await token("write",{sites:["https://other.example.org/"]});
const plan="sites_plan_inventory",apply="sites_apply_inventory",history="sites_inventory_history",receipt="sites_get_inventory_update";
const details=(path)=>reader.value("sites_get_page",{...args,url:site_url+path});
await writer.value("sites_record_pages",{...args,observed_at:now-100,pages:[
  {url:site_url,title:"Bench",links:["/plans","/docs"]},
  {url,canonical:url,title:"Prices",intent:5,evidence:[proof],topic:"Plans",modified_at:now-200,links:["/docs"]},
  {url:site_url+"docs",title:"Docs",links:[]},
  {url:site_url+"gone",expectation:"gone"},
  {url:site_url+"private",links:["/detail?never-share"]},
]});
const prompt_id=(await writer.value("sites_add_prompts",{...args,prompts:["How much for five people?"]})).prompts[0].id;
const target={...args,url,prompt_id,page_revision:1,revision:0,proof,note:"Includes all seat prices."};
const sample={...args,observed_at:now-50,label:"December build",pages:[
  {url:"/",links:["/plans","/test"]},{url,title:"Team pricing",content_hash:"a".repeat(64)},
  {url:"/test",title:"Try Bench",links:[]},{url:"/docs",title:"Docs"},
]};
const initial=await reader.value(plan,sample);
assert.equal(initial.run.summary.skip,1);
assert.equal((await reader.value(history,args)).runs.length,0);
const data={...sample,add_new:true};
const first=await reader.value(plan,{...data,limit:2});
assert.equal(first.next,2);
assert.equal(first.run.summary.targets,0);
await writer.value("sites_set_answer_target",target);
assert.ok((await writer.call(apply,{...data,digest:first.run.digest})).isError);
const check=await reader.value(plan,data);
assert.deepEqual(check.run.summary,{add:1,update:2,skip:0,blocked:0,unchanged:1,links_added:1,links_removed:1,evidence_pages:1,targets:1});
assert.deepEqual(check.rows[0].links.removed_examples,[site_url+"docs"]);
assert.equal((await reader.value(plan,{...data,state:"add"})).total,1);
const approved={...data,digest:check.run.digest};
await reader.call(apply,approved,403);
for (const request of [plan,apply]) assert.ok((await other.call(request,approved)).isError);
assert.ok((await writer.call(apply,{...approved,add_new:false})).isError);
const race=await Promise.all([writer.value(apply,approved),writer.value(apply,approved)]);
assert.equal(race.filter(c=>c.created).length,1);
assert.equal(race[0].run.id,race[1].run.id);
assert.equal((await writer.value(apply,approved)).created,false);
const id=race[0].run.id;
assert.ok((await other.call(receipt,{...args,id})).isError);
const saved=await reader.value(receipt,{...args,id,limit:1});
assert.equal(saved.next,1);
assert.equal(saved.total,4);
assert.equal((await reader.value(history,args)).runs.length,1);
assert.equal((await reader.value(plan,data)).run.summary.unchanged,4);
assert.deepEqual((await details("")).links.outgoing,[url,site_url+"test"]);
const updated=await details("plans");
assert.deepEqual(updated.inventory.evidence,[proof]);
assert.equal(updated.inventory.intent,5);
assert.equal(updated.inventory.topic,"Plans");
assert.equal(updated.inventory.title,"Team pricing");
assert.equal(updated.inventory.canonical,url);
assert.equal(updated.inventory.modified_at,now-200);
assert.equal(updated.inventory.revision,2);
assert.deepEqual(updated.links.outgoing,[site_url+"docs"]);
assert.equal((await details("docs")).inventory.revision,1);
assert.equal((await details("test")).inventory.links_known,1);
assert.equal((await reader.value("sites_question_brief",{...args,prompt_id})).item.state,"recheck");
const blocked={...data,pages:[{url:"/",title:"Wrong"},{url:"/gone",title:"Back"},{url:"/private",links:[]},{url,modified_at:now-500}]};
const stop=await reader.value(plan,blocked);
assert.equal(stop.run.summary.blocked,3);
assert.doesNotMatch(JSON.stringify(stop),/never-share/);
assert.ok((await writer.call(apply,{...blocked,digest:stop.run.digest})).isError);
assert.equal((await details("")).inventory.title,"Bench");
assert.equal((await reader.value(plan,{...data,observed_at:now-70})).run.summary.blocked,3);
const options=await Promise.all(["a","b"].map(async name=>{
  const request={...args,observed_at:now-20,add_new:true,pages:[{url:"/test",title:name},{url:"/unique-"+name,title:name}]};
  const {run}=await reader.value(plan,request);
  return {...request,digest:run.digest};
}));
const result=await Promise.all(options.map(opt=>writer.call(apply,opt)));
assert.equal(result.filter(r=>r.isError).length,1);
const winner=(await details("test")).inventory.title;
assert.ok((await details("unique-"+winner)).inventory);
assert.ok(!(await details("unique-"+(winner==="a"?"b":"a"))).inventory);
assert.equal((await reader.value(history,args)).runs.length,2);
assert.equal((await writer.value(apply,approved)).created,false);
assert.equal((await details("test")).inventory.title,winner);
console.log("PASS inventory planning, protected metadata, atomic races, repeat receipts, scoped history, unobserved links and stale answer targets");

const large={...args,observed_at:now,add_new:true,label:"Wide build",
  pages:Array.from({length:100},(_,i)=>({url:"/large-"+i,title:"Large "+i,links:Array.from({length:25},(_,j)=>"/go-"+j)}))};
const shape=await reader.value(plan,{...large,limit:1});
assert.equal(shape.run.summary.links_added,2500);
await writer.value(apply,{...large,digest:shape.run.digest});
const swap={...large,observed_at:now+1,pages:large.pages.map(p=>({...p,links:p.links.map(l=>l+"-v2")}))};
const delta=await reader.value(plan,{...swap,limit:1});
assert.equal(delta.run.summary.links_removed,2500);
assert.equal(delta.run.summary.links_added,2500);
assert.equal(delta.rows[0].links.removed_examples.length,3);
await writer.value(apply,{...swap,digest:delta.run.digest});
assert.equal((await reader.value(plan,{...swap,limit:1})).run.summary.unchanged,100);
assert.equal((await details("large-72")).links.outgoing.length,25);
console.log("PASS 100-page build with 2,500 link additions and removals, atomic update and identical comparison");
