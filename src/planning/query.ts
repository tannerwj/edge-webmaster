import * as Effect from "effect/Effect";
import { operation, database, fail } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, integer, listField, textField } from "../sites/validate";
import { OpError } from "../util";
import { selection } from "../visibility/answers";
import { brandKey, brandList } from "../visibility/brands";
import type { PublisherInput } from "../visibility/model";
import { GOALS, type Limits, type AnswerPoint } from "./model";
import { planSources } from "./plan";

function cap(value: unknown) {
  if (value==null) return null;
  if (typeof value!=="number" || !Number.isFinite(value) || value<0 || value>1e9 || Math.round(value*100)/100!==value)
    throw new OpError("Use a nonnegative cost cap up to one billion with at most two decimals, or omit the cap.");
  return value;
}

function host(value: string) {
  const name = value.toLowerCase();
  const parsed = URL.parse("https://"+name);
  if (!parsed || parsed.hostname!==name || !name.includes(".") || !/^[a-z0-9.-]+$/.test(name))
    throw new OpError("Exclude exact hostnames without a scheme, port or path.");
  return name.replace(/^www\./,"");
}

export function limitsFor(args: Args): Limits {
  const competitor = textField(args.competitor,"Competitor",100);
  const goal = choice(args.goal ?? "missed",GOALS);
  if (goal==="all" && competitor) throw new OpError("Filter a competitor only when reviewing missed recommendations.");
  if (args.one_per_host != null && typeof args.one_per_host!=="boolean") throw new OpError("Use true or false for one_per_host.");
  return {
    goal,competitor,min_intent:integer(args.min_intent ?? 3,1,5,"Minimum intent"),
    min_days:integer(args.min_days ?? 1,1,365,"Minimum citation days"),max_sources:integer(args.max_sources ?? 5,1,10,"Sources"),
    max_effort:integer(args.max_effort ?? 12,1,50,"Available effort"),max_cost:cap(args.max_cost),
    one_per_host:args.one_per_host!==false,exclude_hosts:[...new Set(listField(args.exclude_hosts,"excluded hosts",25,253).map(host))],
  };
}

interface Packed extends Omit<AnswerPoint,"choices"|"citations"|"current"> {
  choices: string | null;
  citations: string;
  classification: string | null;
  count: number;
}

const readAnswers = operation(function* (ctx: ToolCtx, site: Site, args: Args, limits: Limits) {
  const signature = yield* brandKey(brandList(site));
  const { fromPrompts,params,clause } = selection(site,{...args,unreviewed:false},signature,limits.min_intent);
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `WITH recent AS (
      SELECT a.id,a.prompt_id,p.question,p.intent,a.observed_at,a.engine,a.model,a.channel,
        a.classification,a.citations,a.review->'recommendations' AS choices
      ${fromPrompts} ${clause}
    ), sized AS (
      SELECT *,sum(length(cast(citations||question||coalesce(choices,'') AS blob)))
        OVER (ORDER BY observed_at DESC,id) AS bytes FROM recent
    )
    SELECT *,(SELECT count(*) FROM recent) AS count FROM sized
      WHERE bytes<=4000000 ORDER BY observed_at DESC,id LIMIT 2000`,
  ).bind(...params,2001,0).all<Packed>());
  const limited = (results[0]?.count ?? 0)>results.length;
  const answers = results.map(row=>({
    ...row,current:row.classification===signature,choices:row.choices ? JSON.parse(row.choices) : null,
    citations:JSON.parse(row.citations),
  })) as AnswerPoint[];
  return { answers,limited };
});

export const sourcePlan = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx,args);
  const limits = limitsFor(args);
  if (limits.competitor===site.name) return yield* fail("Use another brand for the competitor filter.");
  const [{answers,limited},inputs] = yield* Effect.all([
    readAnswers(ctx,site,args,limits),
    database(() => ctx.env.DB.prepare("SELECT url,cost,effort FROM visibility_sources WHERE site_url=?1 ORDER BY updated_at DESC,url LIMIT 1001")
      .bind(site.site_url).all<PublisherInput>()),
  ], { concurrency: 4 });
  const notes = [];
  if (limited) notes.push("Latest "+answers.length+" matching answers within the sample budget. Narrow the filters to reduce omissions.");
  if (inputs.results.length>1000) notes.push("Only the latest 1,000 source estimates are available.");
  return planSources(site.site_url,site.name,answers,inputs.results.slice(0,1000),limits,notes);
});
