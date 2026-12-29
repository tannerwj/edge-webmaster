import { operation, type Steps } from "../effects/program";
import { obj } from "../registry";
import type { ToolCtx } from "../registry";
import type { ReportData } from "../signals/model";
import { siteTool } from "../sites/definition";
import { getSite, type Args } from "../sites/store";
import { choice, textField } from "../sites/validate";
import { inventory } from "./data";
import { analyze } from "./graph";
import { FILTERS, CHANGES, type LinkMap, type LinkPage } from "./model";
import { ranking, routeFor, scope, statistics } from "./routes";
import { checkVersion, pageRange, simulate } from "./simulate";

const linkMap = operation(function* (ctx: ToolCtx, args: Args): Steps<LinkMap> {
  const site = yield* getSite(ctx,args);
  const data = yield* inventory(ctx,site.site_url,args.entry);
  checkVersion(data,args);
  const net = analyze(data.edges,data.root);
  const view = choice(args.view ?? "priorities",FILTERS);
  const pages = ranking(data,net,view,textField(args.search,"Page search",300));
  const total = pages.length;
  const { offset,end,next } = pageRange(args,total);
  return {
    ...scope(data),stats:statistics(data,net),total,next,pages:pages.slice(offset,end),
    route:routeFor(data,net,args.url),
  };
});

function flag(page: LinkPage) {
  const { url,depth,dependents,intent } = page;
  if (depth==null) return {
    kind:"link_unreached",title:"Check for a route to this page",priority:40+intent*7,url,
    evidence:"No recorded path from the homepage. This page has " + page.incoming + " incoming links in the map.",
    action:"Confirm the inventory is complete. Use link_map with this URL to find relevant entrances and simulate_links to test them.",
  };
  if (dependents>0) return {
    kind:"link_required",title:"Review a navigation dependency",priority:45+Math.min(dependents*3,35),url,
    evidence:"Every recorded path to " + dependents + " other pages passes through this URL.",
    action:"Before changing navigation, use simulate_links to test retirement or a second route to the most important destinations.",
  };
  return {
    kind:"link_deep",title:"Check the path to a high-intent page",priority:44+intent*4,url,
    evidence:"The shortest recorded route from the homepage takes " + depth + " links.",
    action:"Use link_map to trace this route. Test a relevant shortcut if it would help visitors.",
  };
}

export const navigationSnapshot = operation(function* (ctx: ToolCtx, site: string): Steps<ReportData> {
  const data = yield* inventory(ctx,site);
  const net = analyze(data.edges,data.root);
  const pages = ranking(data,net,"priorities").filter(p=>p.depth==null || p.dependents || (p.depth>=4 && p.intent>=4));
  const info = scope(data);
  return {
    metrics:{ ...statistics(data,net) },period:"Latest page inventory",
    coverage:info.coverage+" Excluded "+info.excluded_pages+" pages and "+info.excluded_links+" links from eligible sources. Up to 100 priority rows.",
    tables:{ "Navigation":pages.slice(0,100).map(p=>({page:p.url,intent:p.intent,depth:p.depth,dependents:p.dependents,incoming:p.incoming})) },
    findings:pages.slice(0,30).map(flag),
  };
});

const text = { type:"string" };
const integer = { type:"integer" };
const common = {
  entry:{ ...text,description:"Optional tracked directory with trailing slash. Default homepage. Only paths in this directory are included." },
  url:{ ...text,description:"Optional public page to trace. Use an exact site URL or a root-relative path." },
  version:{ ...text,description:"Version returned by link_map. Pass to detect stale plans or pagination." },
  offset:integer,limit:integer,
};
const edit = obj({ action:{ ...text,enum:CHANGES },from:text,to:text },["action","from"]);

export const navigationTools = [
  siteTool("link_map","Trace shortest paths, required pages, unreachable groups and relevant shortcuts in the supplied public page inventory. Include url for a route with examples. Follow next as offset. Read only.",
    linkMap,{ ...common,view:{ ...text,enum:FILTERS },search:text }),
  siteTool("simulate_links","Preview 1–25 add or remove links (from, to) or retire pages (from only) together. Compare routes and dependencies. Include url for its proposed route, version from link_map to check freshness. No changes or provider calls.",
    operation(function* (ctx, args) {
      const site = yield* getSite(ctx,args);
      return simulate(yield* inventory(ctx,site.site_url,args.entry),args);
    }),{ ...common,changes:{ type:"array",items:edit } },["changes"]),
];
