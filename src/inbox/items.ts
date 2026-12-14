import type { Workflow } from "../workflows";
import type { SiteSummary } from "../sites/model";
import type { TaskSummary } from "../tasks/model";
import { SOURCES,type Brief, type Source } from "../signals/model";
import type { Entry,Kind } from "./model";

type Ref=Pick<SiteSummary,"site_url"|"name">;
interface Detail {
  kind:Kind;
  title:string;
  reason:string;
  priority:number;
  owner?:boolean;
  page:string;
  read:string;
  args?:Record<string,unknown>;
  playbook:Workflow;
  reference?:string;
  source?:Source;
  as_of?:number;
  lease_until?:number;
}

function item({site_url,name}:Ref,detail:Detail):Entry {
  const {kind,title,reason,priority,owner,page,read,args,playbook,reference,source,as_of,lease_until}=detail;
  return {
    id:[new URL(site_url).host,kind,source,reference].filter(Boolean).join("/"),site_url,name,kind,
    lane:owner ? "owner" : "agent",priority,title:title.slice(0,140),reason:reason.slice(0,260),
    path:"/sites/"+new URL(site_url).hostname+"/"+page,playbook,reference,source,as_of,lease_until,
    read:{method:"sites."+read,name:"sites_"+read,arguments:{site_url,...args}},
  };
}

export function taskItem(site:Ref,t:TaskSummary):Entry {
  const owner=t.state==="blocked" || t.state==="review";
  const status=t.state==="review" ? "Submitted for review" : t.state==="blocked" ? "Blocked" :
    t.own ? "Claimed by this connection" : t.expired ? "Claim expired" : "Ready to claim";
  return item(site,{
    kind:owner ? "decision" : t.own ? "claim" : "task",owner,reference:t.id,
    priority:t.own ? 100 : owner ? Math.max(86,t.priority) : Math.min(99,Math.max(65,t.priority)),
    title:t.title,reason:status+" · revision "+t.revision+" · priority "+t.priority,page:"tasks/"+t.id,
    read:"get_task",args:{id:t.id},playbook:"task_handoff",as_of:t.updated_at,
    source:t.source || undefined,lease_until:t.own ? t.lease_until : undefined,
  });
}

const workflows:Partial<Record<Source,Workflow>>={
  release:"release_review",inventory:"inventory_update",sitemaps:"sitemap_review",links:"navigation_review",
  logs:"log_investigation",visibility:"recommendation_gaps",evidence:"verify_claims",bing_ai:"bing_ai_review",
  http:"traffic_investigation",
};

export function reports(site:Ref,brief:Brief) {
  const rows:Entry[]=[];
  for (const watch of brief.watches) {
    if (!watch.last_failure && !watch.due) continue;
    const reason=watch.last_failure ? "Check the connection and last attempt before collecting again." : "Due for collection. Verify freshness and quota.";
    rows.push(item(site,{kind:watch.last_failure ? "failure" : "collection",source:watch.source,
      title:SOURCES[watch.source].name+(watch.last_failure ? " collection failed" : " is due"),
      priority:watch.last_failure ? 88 : 58,reason,page:"reports?source="+watch.source,read:"get_brief",args:{limit:1},
      playbook:"site_check_in",as_of:watch.last_attempt ?? undefined}));
  }
  const covered=new Set<string>();
  for (const finding of brief.opportunities) {
    if (finding.task_id) continue;
    const alert=finding.kind==="threshold";
    const key=finding.source+":"+String(alert);
    if (covered.has(key)) continue;
    covered.add(key);
    const report=brief.reports.find(r=>r.source===finding.source);
    rows.push(item(site,{kind:alert ? "alert" : "finding",source:finding.source,reference:finding.id,
      title:finding.title,reason:finding.evidence,priority:Math.min(99,finding.priority),
      page:"opportunities?finding="+finding.id,read:"get_opportunity",args:{id:finding.id},
      playbook:workflows[finding.source] ?? "site_check_in",as_of:report?.captured_at}));
  }
  return rows;
}

interface Counts {
  approvals:number;
  unreviewed:number;
  due:number;
  recheck:number;
  baseline:boolean;
  ready:number;
  review:number;
  blocked:number;
}

export function summaries(site:Ref,counts:Counts) {
  const output:Entry[]=[];
  if (counts.approvals) output.push(item(site,{kind:"approval",owner:true,priority:89,title:"Review pending or uncertain submissions",
    reason:counts.approvals+" need an owner decision. Verify delivery before retrying.",page:"actions",read:"list_actions",playbook:"release_review"}));
  if (counts.due) output.push(item(site,{kind:"experiment",priority:83,title:"Measure completed experiments",
    reason:counts.due+" measurement windows are ready.",page:"experiments",read:"list_experiments",playbook:"experiment_review"}));
  if (counts.recheck) output.push(item(site,{kind:"evidence",priority:73,title:"Recheck answer assignments",
    reason:counts.recheck+" changed or aging page assignments.",page:"visibility/coverage",read:"answer_coverage",args:{state:"recheck",limit:5},playbook:"answer_map"}));
  if (counts.unreviewed) output.push(item(site,{kind:"answers",priority:62,title:"Review AI answers",
    reason:counts.unreviewed+" awaiting review or brand verification.",page:"visibility/answers?unreviewed=1",
    read:"list_answers",args:{unreviewed:true,limit:5},playbook:"recommendation_gaps"}));
  if (counts.baseline) output.push(item(site,{kind:"setup",priority:45,title:"Establish a baseline",
    reason:"No saved reports in scope. Check the brief and the provider links.",page:"overview",read:"readiness",playbook:"site_onboarding"}));
  for (const view of ["ready","review","blocked"] as const) {
    if (counts[view]<=3) continue;
    const owner=view!=="ready";
    output.push(item(site,{kind:owner ? "decision" : "task",owner,priority:owner ? 85 : 64,
      reference:view,title:"Inspect all "+view+" tasks",reason:counts[view]+" tasks in this view. Three shown individually.",
      page:"tasks",read:"list_tasks",args:{view,limit:10},playbook:"task_handoff"}));
  }
  return output;
}
