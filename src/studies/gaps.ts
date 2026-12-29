import * as Effect from "effect/Effect";
import { operation, database, type Steps } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { Args } from "../sites/store";
import { choice,integer } from "../sites/validate";
import { OpError } from "../util";
import { brandKey } from "../visibility/brands";
import { groupKey,matches,params } from "./counts";
import { GAP_VIEWS,type Gap,type GapReport,type GapView } from "./gap-model";
import type { Question,StudyPreview } from "./model";
import { comparison,observation,type Sample } from "./sensitivity";
import { loadStudy,questions } from "./store";

const daily=`WITH answers AS MATERIALIZED (
    SELECT p.value AS prompt_id,t.key AS target,a.id,cast(a.observed_at/86400 AS INTEGER) AS day,
      a.review IS NOT NULL AND a.classification IS ?6 AS ready,
      EXISTS(SELECT 1 FROM json_each(a.citations) c WHERE instr(c.value,?7)=1 OR instr(c.value,?8)=1) AS cited,
      EXISTS(SELECT 1 FROM json_each(a.review,'$.recommendations') r WHERE r.value=?9) AS chosen,
      a.review->>'$.recommendations[0]' AS first_choice
    ${matches}
  ) SELECT prompt_id,target,day,
    CASE WHEN cited AND NOT chosen THEN coalesce(first_choice,'') ELSE '' END AS leader,
    count(*) AS samples,sum(ready) AS ready,sum(cited AND chosen) AS both,
    sum(cited AND NOT chosen) AS cited_only,sum(chosen AND NOT cited) AS chosen_only,
    min(CASE WHEN cited AND NOT chosen THEN id END) AS gap_id,
    min(CASE WHEN chosen THEN id END) AS chosen_id,min(id) AS example_id
  FROM answers GROUP BY prompt_id,target,day,leader ORDER BY prompt_id,target,day DESC,leader LIMIT 12001`;

function grouped(rows:Sample[]) {
  if (rows.length>12000) throw new OpError("Too many daily results to analyze completely. Choose a shorter window or smaller study.");
  const map=new Map<string,Sample[]>();
  for (const row of rows) {
    const key=groupKey(row);
    const group=map.get(key) ?? [];
    group.push(row);
    map.set(key,group);
  }
  return map;
}

const evidence = operation(function* (ctx:ToolCtx, view:StudyPreview) {
  const {study}=view;
  const key=yield* brandKey(study);
  const sql=(period:"current"|"previous")=>ctx.env.DB.prepare(daily).bind(...params(view,period),key,
    study.site_url,study.site_url.replace(/^https:/,"http:"),study.brand);
  const result=yield* database(() => ctx.env.DB.batch<Sample>([sql("current"),sql("previous")]));
  return {current:grouped(result[0]!.results),previous:grouped(result[1]!.results)};
});

function flags(g:Gap) {
  const c=g.current;
  return {all:true,lost:c.cited_but_lost>0,cited:c.cited_only>0,mixed:c.recommended>0 && c.recommended<c.samples,
    sensitive:g.sensitive===true,decline:(g.change ?? 0)<0,gain:(g.change ?? 0)>0};
}

function score(row:Gap) {
  return row.question.intent*row.current.cited_but_lost/row.current.samples;
}

function build({study}:StudyPreview,items:Question[],data:Effect.Success<ReturnType<typeof evidence>>) {
  const rows:Gap[]=[];
  for (const question of items) {
    for (const [i,target] of study.targets.entries()) {
      const key=groupKey({prompt_id:question.id,target:i});
      const now=observation(study,data.current.get(key) ?? []);
      if (!now) continue;
      const prior=observation(study,data.previous.get(key) ?? []);
      rows.push(comparison(question,target,now,prior));
    }
  }
  return rows.sort((a,b)=>score(b)-score(a) || a.current.recommendation_rate-b.current.recommendation_rate ||
    b.question.intent-a.question.intent);
}

export const studyGaps = operation(function* (ctx:ToolCtx, args:Args): Steps<GapReport> {
  const filter=choice(args.view ?? "all",GAP_VIEWS);
  const offset=integer(args.offset ?? 0,0,1000000,"Offset");
  const end=offset+integer(args.limit ?? 5,1,20,"Limit");
  const view=yield* loadStudy(ctx,args);
  const {study,dates,profile_changed}=view;
  const [prompts,data]=yield* Effect.all([questions(ctx,study),evidence(ctx,view)], { concurrency: 4 });
  const rows=build(view,prompts,data);
  const counts={all:0,lost:0,cited:0,mixed:0,sensitive:0,decline:0,gain:0} satisfies Record<GapView,number>;
  const selected=rows.filter(row=>{
    const state=flags(row);
    for (const key of GAP_VIEWS) if (state[key]) counts[key]++;
    return state[filter];
  });
  const notes=[
    "Complete reviewed groups only. Ranked by purchase intent times the fraction citing the site while recommending others exclusively. Leaders are first choices in those answers.",
    "Cited only includes answers with no recommendations. Chosen means recommended at any rank. Links to an exact host count once per answer.",
    "Omit one observed UTC day at a time from either period, keeping the other fixed. Sensitive means this can change the direction or produce or break a tie. Requires two days per period. Diagnostic only, no confidence or causality claim.",
  ];
  if (dates.today===dates.current.end_date) notes.push("Today is still in progress.");
  if (profile_changed) notes.push("The current site profile differs from the saved brand list. Check classifications before acting.");
  return {site_url:study.site_url,study_id:study.id,brand:study.brand,dates,profile_changed,
    expected:study.prompt_ids.length*study.targets.length,included:rows.length,paired:rows.filter(r=>r.previous).length,
    counts,total:selected.length,next:end<selected.length ? end : null,items:selected.slice(offset,end),notes};
});
