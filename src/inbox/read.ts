import * as Effect from "effect/Effect";
import { operation, sha256Hex, fail, type Steps } from "../effects/program";
import { coverageBySite } from "../coverage/targets";
import { dueExperiments } from "../experiments/due";
import { obj,type ToolCtx,type ToolDef } from "../registry";
import { siteBriefs } from "../signals/brief";
import { activity } from "../signals/portfolio";
import type { SiteSummary,Properties } from "../sites/model";
import { getSite,listSites,type Args } from "../sites/store";
import { choice,integer,textField } from "../sites/validate";
import { inboxTasks } from "../tasks/read";
import { nowSec } from "../util";
import { reports,summaries,taskItem } from "./items";
import { LANES,KINDS,type Entry,type Inbox,type Lane } from "./model";

type Website=SiteSummary & {properties:Properties};

const entries = operation(function* (ctx:ToolCtx, sites:Website[], now:number) {
  const [briefs,recent,ready,tasks,coverage]=yield* Effect.all([
    siteBriefs(ctx,sites),activity(ctx,sites),dueExperiments(ctx,sites),inboxTasks(ctx,sites,now),
    coverageBySite(ctx,sites.map(s=>s.site_url),now),
  ], { concurrency: 4 });
  const rows:Entry[]=[];
  for (const [index,site] of sites.entries()) {
    const stats=recent.get(site.site_url)!;
    const brief=briefs[index]!;
    rows.push(...summaries(site,{
      ...stats.queue,approvals:stats.approvals,unreviewed:stats.unreviewed,due:ready.get(site.site_url) ?? 0,
      recheck:coverage.get(site.site_url)?.recheck ?? 0,baseline:!brief.reports.length,
    }),...reports(site,brief));
    for (const task of tasks) if (task.site_url===site.site_url) rows.push(taskItem(site,task));
  }
  return rows;
});

function setup(ctx:ToolCtx) {
  const scoped=!!ctx.grants?.sites?.length;
  const steps=[scoped ? "No saved website matches this grant. Ask the owner to check the website and permissions." :
    "No websites saved in this scope. Review the site's exact HTTPS host, customer brief and verified properties."];
  if (!scoped) steps.push("Use Import sites for a prepared brief or Find sites when provider reads are authorized. Confirm mappings before saving.");
  return {steps,path:scoped ? "/sites" : "/sites/discover"};
}

function matches(entry:Entry,lane:Lane) {
  if (lane==="mine") return entry.kind==="claim";
  return lane==="all" || entry.lane===lane;
}

export function arrange(rows:Entry[],lane:Lane,kind?:Entry["kind"]) {
  const ordered=rows.filter(r=>!kind || r.kind===kind).sort((a,b)=>
    Number(b.kind==="claim")-Number(a.kind==="claim") ||
    (a.lease_until ?? Infinity)-(b.lease_until ?? Infinity) || b.priority-a.priority || a.id.localeCompare(b.id));
  const counts={all:ordered.length,owner:0,agent:0,mine:0};
  for (const r of ordered) {
    counts[r.lane]++;
    if (r.kind==="claim") counts.mine++;
  }
  return {counts,items:ordered.filter(r=>matches(r,lane))};
}

const block = operation(function* (ctx:ToolCtx, args:Args) {
  if (!args.site_url) return yield* listSites(ctx,{limit:50,after:textField(args.after,"After site",270)});
  if (args.after) return yield* fail("Use a single site or a portfolio cursor.");
  return {sites:[yield* getSite(ctx,args)],next:null};
});

const inbox = operation(function* (ctx:ToolCtx, args:Args): Steps<Inbox> {
  const now=nowSec();
  const lane=choice(args.lane ?? "all",LANES);
  const kind=args.kind===undefined ? undefined : choice(args.kind,KINDS);
  const offset=integer(args.offset ?? 0,0,1e6,"Offset");
  const end=offset+integer(args.limit ?? 8,1,25,"Limit");
  const {sites,next}=yield* block(ctx,args);
  const rows:Entry[]=[];
  for (let i=0;i<sites.length;i+=10) rows.push(...yield* entries(ctx,sites.slice(i,i+10),now));
  const {items,counts}=arrange(rows,lane,kind);
  const urls=sites.map(s=>s.site_url);
  const version=yield* sha256Hex(JSON.stringify([urls,lane,kind,items]));
  if (args.version!==undefined && textField(args.version,"Queue version",64,true)!==version)
    return yield* fail("Inbox items changed. Restart this group from offset zero.");
  return {
    access:{scope:ctx.scope,mode:ctx.mode ?? "direct",can_link:ctx.scope==="write" && !ctx.grants && (!ctx.mode || ctx.mode==="direct")},
    now,scanned:sites.length,sites:urls,counts,version,total:items.length,items:items.slice(offset,end),
    next:end<items.length ? end : null,next_after:next ?? null,
    setup:!sites.length && !args.after ? setup(ctx) : undefined,
    coverage:"Ranked across this group of up to 50 permitted sites. Current connection claims first, then priority. Includes three leading ready, review and blocked tasks per site, one active finding and one alert per source. Some rows group work. Counts reflect this group and kind. Each suggested read is local. Verify current evidence, session ownership and permissions before acting.",
  };
});

const text={type:"string"};
const number={type:"integer"};
export const inboxTool:ToolDef={
  name:"sites_inbox",namespace:"sites",write:false,handler:inbox,
  description:"Start here. Prioritize work across permitted sites, with a safe next read for every item. Use lane agent, owner or mine. Follow next as offset with version. When exhausted, use next_after as after without offset or version. Optional site_url for one host. No provider calls.",
  inputSchema:obj({site_url:text,lane:{...text,enum:LANES},kind:{...text,enum:KINDS},after:text,version:text,limit:number,offset:number}),
};
