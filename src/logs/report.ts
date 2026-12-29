import { operation, fail, type Steps } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { ReportData } from "../signals/model";
import { DAY_MS,dayOffset } from "../signals/period";
import type { Finding } from "../signals/search";
import { getSite,type Args } from "../sites/store";
import { integer } from "../sites/validate";
import { logDay } from "./input";
import type { Analysis, Header, Logged, Page } from "./model";
import { saved } from "./store";

function score(page:Page) {
  return page.server_errors*5+page.ai_errors*3+page.missing*2+page.throttled;
}

function issues(item:Logged) {
  const rows:Finding[]=[];
  const ai=item.totals.ai_errors;
  if (ai) rows.push({kind:"log_ai_errors",priority:70,title:"Check failed requests from reported AI clients",
    evidence:ai+" of "+item.totals.ai_requests+" requests from matching user agents returned 4xx or 5xx on "+item.day+".",
    action:"Confirm client identity, access goals and the actual response. Intentional exclusions may be working as designed."});
  for (const p of item.pages) {
    if (!score(p)) continue;
    rows.push({kind:"log_requests",url:p.page,priority:p.server_errors ? 82 : 60,
      title:"Verify the response on a tracked path",
      evidence:item.day+" UTC · "+p.requests+" requests · "+p.server_errors+" server errors · "+p.missing+" missing · "+p.throttled+" throttled · "+p.ai_errors+" reported AI errors.",
      action:"Check the page goal, deployment, edge and origin responses. Verify that this path should still be served."});
    if (rows.length>=25) break;
  }
  return rows;
}

function comparable(current:Logged,prior:Logged|null):Header|null {
  if (!current.complete || !prior?.complete || current.format!==prior.format) return null;
  const {pages:_,agents:__,...header}=prior;
  return header;
}

const check = operation(function* (ctx:ToolCtx, site_url:string, day: string = "", revision?:number) {
  const current=yield* saved(ctx,site_url,day,revision);
  if (!current) return yield* fail("No matching access log import. Prepare a local summary first.");
  current.pages.sort((a,b)=>score(b)-score(a) || b.requests-a.requests || a.page.localeCompare(b.page));
  const previous=comparable(current,yield* saved(ctx,site_url,dayOffset(current.day,-1)));
  const coverage=(current.complete ? "Marked complete. " : "Partial log sample. ")+
    (previous ? "Previous complete UTC day with the same format. Confirm the same traffic source and sampling. " : "No comparable previous day. ")+
    "GET and HEAD responses with status 200–599. Only inventory paths have page detail. User-agent and referrer values are self-reported. Requests may include retries and automated traffic. Provider analytics and these counts can overlap.";
  return {site_url,current,previous,coverage,findings:issues(current)};
});

export const report = operation(function* (ctx:ToolCtx, args:Args): Steps<Analysis> {
  const {site_url}=yield* getSite(ctx,args);
  const day=args.day===undefined ? "" : logDay(args.day);
  const revision=args.revision===undefined ? undefined : integer(args.revision,1,1e9,"Revision");
  if (revision && !day) return yield* fail("Select a day when requesting a revision.");
  const data=yield* check(ctx,site_url,day,revision);
  const start=integer(args.offset ?? 0,0,200,"Offset");
  const end=start+integer(args.limit ?? 25,1,200,"Limit");
  const pages=data.current.pages;
  return {...data,current:{...data.current,pages:pages.slice(start,end)},total:pages.length,next:end<pages.length ? end : null};
});

export const logSnapshot = operation(function* (ctx:ToolCtx, site_url:string): Steps<ReportData> {
  const {current,previous,coverage,findings}=yield* check(ctx,site_url);
  const age=Math.floor(Date.now()/DAY_MS)-Math.floor(Date.parse(current.day)/DAY_MS);
  return {period:current.day+" UTC · "+current.format+" · revision "+current.revision,
    metrics:{...current.totals,age_days:age},previous:previous?.totals,coverage,findings,
    tables:{"Reported clients":current.agents,Pages:current.pages}};
});
