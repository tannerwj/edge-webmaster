import { expect, it } from "vitest";
import { address, type Inventory } from "../src/navigation/data";
import { analyze, shortest } from "../src/navigation/graph";
import { ranking, routeFor, statistics } from "../src/navigation/routes";
import { simulate } from "../src/navigation/simulate";

const site = "https://site.example.org/";
const url = (i: number) => site + (i || "");
function fixture(edges = [[1,2],[3],[3],[4,5],[6],[6],[3],[8],[7],[]]): Inventory {
  const pages = edges.map((row,i) => ({
    id:i, url:url(i), title:"p"+i, topic:i===2 || i===7 ? "Checkout" : "", links_known:i===9 ? 0 : 1,
    intent:i===7 ? 5 : 3, observed_at:1, outgoing:row.length, revision:1,
  }));
  return { pages,edges,entry:site,site,root:0,lookup:new Map(pages.map((p,i)=>[p.url,i])),version:"abc",excluded:0 };
}

it("finds a required page in a cycle despite multiple incoming links and alternate paths",()=>{
  const data = fixture();
  const net = analyze(data.edges,0);
  expect(net.depth).toEqual([0,1,1,2,3,3,4,-1,-1,-1]);
  expect(net.gate).toEqual([-1,-1,-1,-1,3,3,3,-1,-1,-1]);
  expect(net.dependents[3]).toBe(3);
  expect(shortest(net,6)).toEqual([0,1,3,4,6]);
  expect(shortest(net,8)).toEqual([]);
  expect(statistics(data,net)).toMatchObject({pages:10,required:1,deep:1,unchecked:1,high_intent_unreached:1,unreached:3});
  expect(ranking(data,net,"unreached").map(p=>p.url)).toEqual([url(7),url(8),url(9)]);
  expect(routeFor(data,net,"/7")?.suggestions).toMatchObject([{from:url(2),depth:2}]);
  expect(routeFor(data,net,"/3")?.examples).toEqual([url(4),url(5),url(6)]);
});

it("shows losses, deeper detours, alternatives and dependencies without mutating the graph",()=>{
  const data = fixture();
  const original = JSON.stringify(data);
  const retire = {action:"retire",from:"/3"};
  const loss = simulate(data,{changes:[retire],url:"/6"});
  expect(loss.outcomes).toMatchObject({lost:3,retired:1});
  expect(loss.after).toMatchObject({pages:9,reachable:3,unreached:6});
  expect(loss.route?.path).toEqual([]);
  const recover = simulate(data,{changes:[retire,{action:"add",from:"/2",to:"/4"},{action:"add",from:"/2",to:"/7"}],url:"/8"});
  expect(recover.outcomes).toMatchObject({retired:1,lost:1,reached:2,closer:2});
  expect(recover.route?.path).toEqual([site,url(2),url(7),url(8)]);
  const longer = simulate(data,{changes:[{action:"remove",from:"/",to:"/2"},{action:"add",from:"/6",to:"/2"}],limit:1});
  expect(longer.outcomes.farther).toBe(1);
  expect(longer.outcomes.dependency).toBeGreaterThan(0);
  expect(longer.next).toBe(1);
  expect(JSON.stringify(data)).toBe(original);
});

it("rejects stale, ambiguous, out-of-scope, contradictory or unchecked edits",()=>{
  const data = fixture();
  const add = {action:"add",from:"/1",to:"/7"};
  expect(()=>simulate(data,{version:"old",changes:[add]})).toThrow(/changed/);
  for (const changes of [[],[add,add],[add,{action:"retire",from:"/1"}],[{action:"retire",from:"/"}],
    [{...add,to:"/3"}],[{...add,action:"remove"}],[{...add,from:"/9"}],[{...add,to:"/1"}],[{...add,to:"/unknown"}],Array(26).fill(add)])
    expect(()=>simulate(data,{changes})).toThrow();
  for (const v of ["https://x.example.org/","/a#x","//evil.com","/u%40example.org","/private?key=123"])
    expect(()=>address(v,site)).toThrow();
});

it("agrees with exhaustive removal for randomized directed graphs with multiple entrances and cycles",()=>{
  let seed = 137;
  function next() { seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296; }
  const ids = Array.from({length:16},(_,i)=>i);
  for(let test=0;test<250;test++) {
    const edges = ids.map(i=>ids.filter(j=>i!==j && next()<(test%5+1)*.05));
    const root = test%ids.length;
    const net = analyze(edges,root);
    const expected = ids.map(skip=>{
      if (root===skip) return 0;
      const seen = new Set([root]);
      for(const v of seen) for(const to of edges[v]!) if(to!==skip) seen.add(to);
      return ids.filter(i=>i!==skip && net.depth[i]!>=0 && !seen.has(i)).length;
    });
    expect(net.dependents).toEqual(expected);
  }
});

it("bounds deep route output and handles a full-size link map without recursive calls",()=>{
  const chain = Array.from({length:1500},(_,i)=>i===1499 ? [] : [i+1]);
  const data = fixture(chain);
  const net = analyze(chain,0);
  expect(net.dependents[1]).toBe(1498);
  expect(routeFor(data,net,"/1499")).toMatchObject({omitted:1480});
  const dense = chain.map((_,i)=>Array.from({length:16},(_,j)=>(i+j+1)%1500));
  expect(analyze(dense,0).dependents.every(n=>!n)).toBe(true);
});
