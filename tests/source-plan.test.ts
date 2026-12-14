import { expect, it } from "vitest";
import { planSources } from "../src/planning/plan";
import { limitsFor } from "../src/planning/query";
import type { AnswerPoint } from "../src/planning/model";

const site = "https://example.com/";
const source = (i: number)=>"https://journal"+i+".org/test";
const point = (n: number, urls: string[], extra: Partial<AnswerPoint>={}): AnswerPoint=>({
  id:"a"+n, prompt_id:"q"+n, question:"Buyer question "+n, engine:"A", model:"m1", channel:"import", intent:5,
  observed_at:n*86400, choices:["Peer"], citations:urls, current:true, ...extra,
});
const cost = (url: string, cost:number, effort=1)=>({ url,cost,effort,note:"" });
const a=source(1), b=source(2), c=source(3);
const run=(rows:AnswerPoint[],args={},input:ReturnType<typeof cost>[] = [])=>
  planSources(site,"Owner",rows,input,limitsFor(args));

it("optimizes the union instead of picking the two most frequently cited URLs",()=>{
  const rows=[[a,b],[a,b],[a,c],[a,c],[b],[c]].map((urls,i)=>point(i,urls));
  const result=run(rows,{max_sources:2,max_cost:5},[cost(a,1),cost(b,2),cost(c,3)]);
  expect(result.strategy).toBe("exact");
  expect(result.selected.map(p=>p.url)).toEqual([b,c]);
  expect(result.totals).toMatchObject({share:1,covered:6,known_cost:5,overlap:0});
  const overlap=run(rows,{max_sources:2,exclude_hosts:["www.journal3.org"]});
  expect(overlap.totals.overlap).toBe(2);
  expect(overlap.selected[1]?.new_answers).toBe(1);
  expect(overlap.totals.share).toBeCloseTo(5/6);
  expect(overlap.uncovered[0]?.example).toBe("a5");
});

it("balances uneven samples by question, engine, model and method, keeping misses without citations",()=>{
  const rows=Array.from({length:20},(_,i)=>point(i,[a],{prompt_id:"one",intent:4}));
  rows.push(point(20,[b],{prompt_id:"one",engine:"B",intent:4}),point(21,[c],{intent:3}),point(22,[site,"https://www.example.com/other"]));
  const result=run(rows,{max_sources:1});
  expect(result.selected[0]?.url).toBe(c);
  expect(result.sample).toMatchObject({eligible:23,matched:23,groups:4,questions:3,without_external:1});
  expect(result.totals.share).toBeCloseTo(3/12);
  expect(result.uncovered[0]?.weight_share).toBeCloseTo(5/12);
});

it("excludes old brand matches and unknown reviews from recommendation gaps",()=>{
  const answers=[point(0,[a],{choices:[]}), point(1,[b],{choices:null}),point(2,[c],{current:false}),
    point(3,[a],{choices:["Owner","Peer"]}),point(4,[c,c]),point(5,[c],{choices:["Other"]})];
  const gaps=run(answers,{competitor:"Peer"});
  expect(gaps.sample).toMatchObject({total:6,eligible:4,unreviewed:1,recheck:1,matched:1});
  expect(gaps.totals.covered).toBe(1);
  expect(gaps.selected[0]?.citations).toBe(1);
  expect(run(answers,{goal:"not_chosen"}).sample.matched).toBe(3);
  expect(run(answers,{goal:"all"}).sample.matched).toBe(5);
  expect(run([point(0,[a],{choices:null})]).totals.share).toBeNull();
  expect(run([point(0,[])]).totals.share).toBe(0);
});

it("enforces effort, known zero and unknown cost, decimal budgets and normalized host diversity",()=>{
  const same = "https://www.journal1.org/second";
  const rows=[point(0,[a]),point(1,[b]),point(2,[c]),point(3,[same])];
  const priced=[cost(a,0.1),cost(b,0.2),cost(c,0)];
  const full=run(rows,{max_cost:0.3},priced);
  expect(full.totals).toMatchObject({known_cost:0.3,covered:3,unknown_cost:0});
  expect(full.pool.missing_cost).toBe(1);
  expect(run(rows,{max_cost:0},priced).selected.map(x=>x.url)).toEqual([c]);
  expect(run(rows,{max_cost:0},[cost(a,0.001)]).selected).toHaveLength(0);
  expect(run(rows,{max_effort:2}).selected).toHaveLength(0);
  expect(run(rows).selected).toHaveLength(3);
  expect(run(rows,{one_per_host:false}).selected).toHaveLength(4);
  expect(run(rows,{min_days:2}).pool.too_few_days).toBe(4);
  expect(run([point(0,[a]),point(1,[a])],{min_days:2}).selected).toHaveLength(1);
});

it("discloses larger search heuristics and rejects malformed constraints",()=>{
  const many=Array.from({length:80},(_,i)=>point(i,[source(i),source(i+1)]));
  const result=run(many,{max_effort:7});
  expect(result.strategy).toBe("greedy");
  expect(result.totals.covered).toBe(4);
  expect(result.totals.effort).toBe(6);
  for (const args of [{max_cost:-1},{max_cost:1.001},{max_cost:"1"},{min_days:0},{max_sources:11},{one_per_host:1},
    {goal:"all",competitor:"Other"},{exclude_hosts:["evil.test/path"]}]) expect(()=>limitsFor(args)).toThrow();
});
