import { indexOf, type Inventory } from "./data";
import { shortest, type Network } from "./graph";
import type { Filter, LinkPage, Route, Stats } from "./model";

const depth = (value: number) => value < 0 ? null : value;
const links = (data: Inventory, indices: number[]) => indices.map(i => data.pages[i]!.url);

export function pageAt(data: Inventory, net: Network, i: number): LinkPage {
  const p = data.pages[i]!;
  return {
    url:p.url,title:p.title,topic:p.topic,intent:p.intent,revision:p.revision,links_known:Boolean(p.links_known),
    depth:depth(net.depth[i]!),incoming:net.incoming[i]!.length,outgoing:net.edges[i]!.length,
    dependents:net.dependents[i]!,required_via:data.pages[net.gate[i]!]?.url ?? null,
  };
}

export function statistics(data: Inventory, net: Network, retired = new Set<number>()): Stats {
  const pages = data.pages.length-retired.size;
  const reachable = net.depth.filter(d => d>=0).length;
  const selected = data.pages.filter((_,i) => !retired.has(i));
  return {
    pages, links:net.edges.reduce((n,e) => n+e.length,0), reachable, unreached:pages-reachable,
    high_intent_unreached:data.pages.filter((p,i) => p.intent>=4 && !retired.has(i) && net.depth[i]===-1).length,
    deep:net.depth.filter(d => d>=4).length,
    required:net.dependents.filter(n => n>0).length, unchecked:selected.filter(p => !p.links_known).length,
    max_depth:Math.max(...net.depth),
  };
}

export function scope(data: Inventory) {
  const times = data.pages.map(p=>p.observed_at);
  const excluded_links = data.pages.reduce((n,p,i) => n+p.outgoing-data.edges[i]!.length,0);
  return {
    site_url:data.site, entry:data.entry, version:data.version, oldest:Math.min(...times),newest:Math.max(...times),
    excluded_pages:data.excluded,excluded_links,
    coverage:"Recorded links within the entry directory between indexable public pages with matching or unspecified canonicals. " +
      "The entry has depth zero. Deep means four or more links. A required page is on every recorded route to one or more other pages. " +
      "An absent route can reflect incomplete inventory, excluded URLs, stale records or links through another directory. Check live navigation before acting.",
  };
}

function filterPage(p: LinkPage, view: Filter) {
  switch (view) {
    case "all": return true;
    case "unreached": return p.depth == null;
    case "required": return p.dependents>0;
    case "deep": return p.depth!=null && p.depth>=4;
    case "unchecked": return !p.links_known;
    case "priorities": return p.depth==null || p.dependents>0 || p.depth>=4 || !p.links_known;
  }
}

function priority(p: LinkPage) {
  if (p.depth==null) return 60+p.intent*6;
  if (p.dependents) return 55+Math.min(40,p.dependents*4);
  return p.depth>=4 ? 30+p.intent*4 : p.links_known ? 0 : 20;
}

export function ranking(data: Inventory, net: Network, view: Filter, search = "") {
  const key = search.toLowerCase();
  return data.pages.map((_,i) => pageAt(data,net,i)).filter(p =>
    filterPage(p,view) && (!key || [p.title,p.topic,p.url].join(" ").toLowerCase().includes(key))
  ).sort((a,b) => priority(b)-priority(a) || b.dependents-a.dependents || b.intent-a.intent || a.url.localeCompare(b.url));
}

function via(net: Network, page: number, required: number) {
  if (required < 0) return false;
  for (let i=page; i>=0; i=net.gate[i]!) if (i===required) return true;
  return false;
}

function proposed(data: Inventory, net: Network, index: number, i: number) {
  const from = data.pages[i]!;
  const target = data.pages[index]!;
  const nextDepth = net.depth[i]!+1;
  if (!nextDepth || i===index || !from.links_known || net.edges[i]!.includes(index)) return;
  const topic = Boolean(from.topic) && from.topic.toLowerCase()===target.topic.toLowerCase();
  const directory = new URL(".",target.url).href;
  const nearby = directory!==data.entry && from.url.startsWith(directory);
  if (!nearby && !topic) return;
  const shortens = net.depth[index]===-1 || nextDepth<net.depth[index]!;
  const bypass = net.gate[index]!>=0 && !via(net,i,net.gate[index]!);
  if (!shortens && !bypass) return;
  return {
    from:from.url,depth:nextDepth,score:Number(topic)*5+Number(bypass)*2+Number(shortens),
    reason:(topic ? "Same topic." : "Same directory.") + (bypass ? " Bypasses the current required page." : " Offers a shorter or new route."),
  };
}

function suggestions(data: Inventory, net: Network, index: number) {
  const rows = data.pages.flatMap((_,i) => proposed(data,net,index,i) ?? []);
  return rows.sort((a,b) => b.score-a.score || a.depth-b.depth || a.from.localeCompare(b.from)).slice(0,5)
    .map(({ from,depth,reason }) => ({ from,depth,reason }));
}

export function routeFor(data: Inventory, net: Network, url: unknown, retired = new Set<number>()): Route | undefined {
  if (!url) return;
  const i = indexOf(data,url);
  if (retired.has(i)) return;
  const path = shortest(net,i);
  const affected = data.pages.flatMap((p,v) => v!==i && via(net,v,i) ? [p] : []);
  return {
    page:pageAt(data,net,i),path:links(data,path.length>20 ? [...path.slice(0,10),...path.slice(-10)] : path),
    omitted:Math.max(0,path.length-20),suggestions:suggestions(data,net,i),
    sources:links(data,net.incoming[i]!.slice(0,10)),targets:links(data,net.edges[i]!.slice(0,10)),
    examples:affected.sort((a,b) => b.intent-a.intent).slice(0,10).map(p=>p.url),
  };
}
