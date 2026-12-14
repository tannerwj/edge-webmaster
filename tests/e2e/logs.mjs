import assert from "node:assert/strict";
import { execFileSync,spawnSync } from "node:child_process";
import { mkdtempSync,writeFileSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { workspace,token } from "./site-client.mjs";

const site_url="https://counts.example.com/";
const args={site_url};
await workspace("save_site",{ ...args,name:"Harbor",properties:{},profile:{} });
const options={mode:"site",site_url,revision:1,providers:[]};
const writer=await token("write",undefined,options);
const reader=await token("read",undefined,options);
const other=await token("read",{sites:["https://other.example.org/"]});
const scope="sites_log_scope",check="sites_preview_logs",save="sites_import_logs",report="sites_log_report",list="sites_list_log_days";
const url=site_url+"plans";
await writer.value("sites_record_pages",{...args,pages:[site_url,url,site_url+"private?never-share",site_url+"never%40share"]});
assert.ok((await other.call(scope,args)).isError);
assert.equal((await reader.value(scope,{...args,limit:1})).next,1);
const items=await reader.value(scope,args);
assert.deepEqual(items.paths,["/","/plans"]);
const log=(path,status,agent,day="2026-01-02",extra={})=>JSON.stringify({
  ip:"192.0.2.35",host:"counts.example.com",method:"GET",path,status,user_agent:agent,referrer:"",
  timestamp:day+"T03:00:00Z",...extra,
});
const rows=[
  log("/plans?token=never-share",403,"Mozilla/5.0 OAI-SearchBot/1.2"),
  log("/plans",500,"GPTBot/1.0"),log("/unseen/private",404,"Googlebot"),
  log("/",200,"Browser","2026-01-02",{referrer:"https://chatgpt.com/private/never-share"}),
  log("/plans",200,"Googlebot","2026-01-02",{host:"another.example.com"}),
  log("/plans",200,"Googlebot","2026-01-01"),log("/",200,"x","2026-01-02",{method:"POST"}),
].join("\n");
const script=fileURLToPath(new URL("../../scripts/summarize-logs.mjs",import.meta.url));
const dir=mkdtempSync(join(tmpdir(),"counts-"));
let aggregate;
try {
  const filename=join(dir,"scope.json");
  writeFileSync(filename,JSON.stringify(items));
  const cli=[script,"--scope",filename,"--day","2026-01-02","--format","json","--complete"];
  const result=spawnSync(process.execPath,cli,{input:rows,encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stderr),{lines:7,invalid:0,other_host:1,other_day:1,other_method:1});
  assert.doesNotMatch(result.stdout+result.stderr,/never-share|192\.0\.2|plans|private|example|Mozilla|token/);
  aggregate=JSON.parse(result.stdout);
  assert.throws(()=>execFileSync(process.execPath,[...cli.slice(0,-2),"combined"],{input:rows,stdio:"pipe"}));
} finally {rmSync(dir,{recursive:true,force:true});}
const input={...args,aggregate};
assert.equal(aggregate.totals.requests,4);
assert.equal(aggregate.totals.ai_requests,2);
assert.equal(aggregate.totals.ai_referrals,1);
assert.equal(aggregate.totals.ai_errors,2);
const preview=await reader.value(check,input);
assert.equal(preview.matched_requests,3);
assert.equal(preview.revision,0);
assert.ok((await other.call(check,input)).isError);
for (const diff of [{raw:"bad"},{pages:[{...aggregate.pages[0],path:"/"}]},{version:"x"},{agents:[]},
  {pages:[{...aggregate.pages[0],index:4}]},{totals:{...aggregate.totals,requests:1}}])
  assert.ok((await reader.call(check,{...args,aggregate:{...aggregate,...diff}})).isError);
const approved={...input,digest:preview.digest,revision:0};
await reader.call(save,approved,403);
assert.ok((await writer.call(save,{...approved,aggregate:{...aggregate,complete:false}})).isError);
const race=await Promise.all([writer.call(save,approved),writer.call(save,approved)]);
assert.equal(race.filter(r=>r.structuredContent?.created).length,1);
assert.equal((await writer.value(save,approved)).created,false);
assert.ok((await other.call(report,args)).isError);
const sample=await reader.value(report,{...args,limit:1});
assert.equal(sample.current.pages[0].page,url);
assert.equal(sample.previous,null);
assert.equal(sample.next,1);
assert.equal(sample.current.pages[0].denied,1);
assert.doesNotMatch(JSON.stringify(sample),/never-share|192\.0\.2|private|another/);
async function upload(change,revision) {
  const payload={...args,aggregate:{...aggregate,...change}};
  const preview=await reader.value(check,payload);
  const data={...payload,digest:preview.digest,revision};
  return writer.call(save,data);
}
assert.ok((await upload({day:"2026-01-01"},0)).structuredContent.created);
assert.equal((await reader.value(report,args)).previous.day,"2026-01-01");
assert.ok((await upload({day:"2026-01-01",complete:false},0)).isError);
assert.ok((await upload({day:"2026-01-01",complete:false},1)).structuredContent.created);
assert.equal((await reader.value(report,args)).previous,null);
assert.equal((await reader.value(list,args)).days.length,2);
assert.equal((await reader.value(list,{...args,day:"2026-01-01"})).days.length,2);
assert.equal((await reader.value(report,{...args,day:"2026-01-01",revision:1})).current.complete,true);
const data=await writer.value("sites_refresh",{...args,sources:["logs"]});
assert.equal(data.results[0].report.metrics.server_errors,1);
assert.equal((await reader.value("sites_get_page",{...args,url})).metrics.log_ai_errors,2);
assert.ok((await reader.value("sites_get_brief",args)).opportunities.some(o=>o.kind==="log_ai_errors"));
await writer.value("sites_record_pages",{...args,pages:[site_url+"catalog"]});
assert.ok((await writer.call(save,approved)).isError);
console.log("PASS offline logs to stored counts, exact-host UTC filtering, no private paths, revision control, prior day, page evidence and stale scope");
