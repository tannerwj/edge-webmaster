import { sha256Hex } from "../src/effects/program";
import * as Effect from "effect/Effect";
import { expect,it } from "vitest";
import { summarize, type Format } from "../src/logs/aggregate";
import { parseAggregate } from "../src/logs/input";

const site_url="https://sample.example.org/";
const host=new URL(site_url).hostname;
const paths=["/","/news"];
const version=await Effect.runPromise(sha256Hex(JSON.stringify([site_url,paths])));
const scope={site_url,paths,version};
const day="2026-01-17";
async function *parts(value:string) {
  const bytes=new TextEncoder().encode(value);
  for (let p=0;p<bytes.length;p+=31) yield bytes.slice(p,p+31);
}
const run=(rows:string[],format:Format="json")=>summarize(parts(rows.join("\r\n")),scope,day,format);
const raw=(data:object={})=>JSON.stringify({
  host,path:"/news",method:"GET",timestamp:day+"T00:00:25Z",status:200,user_agent:"",referrer:"",...data,
});

it("streams common combined logs across chunk boundaries and offsets without retaining raw data",async()=>{
  const line='192.0.2.1 - person [16/Jan/2026:23:10:00 -0700] "GET /?contact=private HTTP/1.1" 429 33 "https://chatgpt.com/private" "Browser; GPTBot/1.2"';
  const {aggregate,stats}=await run([line,line.replace("16/Jan","17/Jan"),"invalid"],"combined");
  expect(stats).toMatchObject({lines:3,other_day:1,invalid:1});
  expect(aggregate.totals).toMatchObject({ai_requests:1,ai_errors:1,ai_referrals:1,throttled:1,client_errors:1});
  expect(aggregate.pages[0]?.index).toBe(0);
  expect(JSON.stringify(aggregate)).not.toMatch(/person|192|private|contact|Browser|chatgpt/);
  expect(parseAggregate(aggregate)).toEqual(aggregate);
});

it("limits host, statuses and methods, preserves unknown paths only in totals and drops malformed dates",async()=>{
  const {stats,aggregate}=await run([raw(),raw({host:"other."+host}),raw({path:"/other",status:404}),
    raw({method:"POST"}),raw({status:603}),raw({timestamp:"2026-01-17T12:00:00"}),raw({timestamp:"2026-02-30T02:00:00Z"}),
    raw({path:"/news/",status:301}),raw({status:200,user_agent:null}),raw({referrer:"https://chatgpt.com.fake.example.org/"}),raw({method:"HEAD",status:401})]);
  expect(stats).toMatchObject({other_host:1,other_method:1,invalid:4});
  expect(aggregate.totals).toMatchObject({requests:5,denied:1,missing:1,ai_referrals:0});
  expect(aggregate.pages).toHaveLength(1);
  expect(aggregate.pages[0]?.requests).toBe(3);
});

it("recognizes bounded client names without classifying search engines or lookalikes as AI",async()=>{
  const names=["Googlebot","bingbot/2.0","not-GPTBot","GPTBot-not","ClaudeBot/3.0","ChatGPT-User/1.0","Claude-SearchBot","Perplexity-User"];
  const {aggregate}=await run(names.map(user_agent=>raw({user_agent})));
  expect(aggregate.agents).toHaveLength(6);
  expect(aggregate.totals.ai_requests).toBe(4);
  expect(parseAggregate(aggregate)).toEqual(aggregate);
});

it("uses Cloudflare HTTP field names and filters the host before counting",async()=>{
  const body={ClientRequestHost:host,ClientRequestPath:"/news",ClientRequestMethod:"GET",EdgeResponseStatus:502,
    ClientRequestUserAgent:"PerplexityBot/1.0",ClientRequestReferer:"https://claude.ai/private",EdgeStartTimestamp:"2026-01-17T18:00:00.236779125Z"};
  const {aggregate}=await run([JSON.stringify(body),JSON.stringify({...body,ClientRequestHost:"sub."+host})],"cloudflare");
  expect(aggregate.totals).toMatchObject({server_errors:1,ai_referrals:1,requests:1});
  expect(aggregate.agents).toEqual([{name:"PerplexityBot",requests:1,errors:1}]);
});

it("rejects incomplete scopes, reordering, extra fields and impossible totals",async()=>{
  await expect(summarize(parts(raw()),{...scope,paths:["/news","/"]},day,"json")).rejects.toThrow(/incomplete/);
  const {aggregate:a}=await run([raw()]);
  for (const p of [{...a,totals:{...a.totals,client_errors:1,missing:1,throttled:1}},
    {...a,pages:a.pages.concat(a.pages)}, {...a,agents:[{name:"NotListed",requests:1,errors:0}]},
    {...a,day:"2026-02-31"},{...a,pages:[{...a.pages[0],user_agent:"private"}]},
    {...a,complete:true,day:new Date().toISOString().slice(0,10)}]) expect(()=>parseAggregate(p)).toThrow();
});
