import * as Effect from "effect/Effect";
import { operation, type Steps } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, integer } from "../sites/validate";
import { nowSec } from "../util";
import { branches, fanout, outcomes } from "./answers";
import { inputs, questionsFor } from "./data";
import { suggestions } from "./matches";
import { STATES, type Brief, type Coverage, type Question, type Scope, type State, type SummaryRow } from "./model";
import { targetState } from "./targets";

const urgency: Record<State,number> = { unmapped: 20, candidate: 15, needs_proof: 12, recheck: 25, supported: 0 };
const nextStep: Record<State,string> = {
  unmapped: "Inspect the full site and verify buyer intent before proposing a new page.",
  candidate: "Read the candidate pages and select the best existing answer. Check for duplicate intent.",
  needs_proof: "Document a concrete example, measurement or demonstration and verify that the page shows it.",
  recheck: "Review the current page and confirm its evidence again or choose another target.",
  supported: "Check the selected evidence against the live page and retest the original question.",
};

function settings(args: Args): Scope {
  const until = integer(args.until ?? nowSec()+1,1,253402300799,"End time");
  const since = integer(args.since ?? Math.max(0,until - 90 * 86400),0,until-1,"Start time");
  return { since, until, sources: [], limited: [],
    methodology: "Exploratory. One count per observed answer for each term. Exact host public HTTPS citations only. Reviews must match the current brand list. " +
      "Latest permitted reports retain their own reporting periods. Normalized query matches and text overlap suggest pages to read. " +
      "A shared term cannot attribute a citation, recommendation or key event to a specific search. Missing data is unknown." };
}

type Inputs = Effect.Success<ReturnType<typeof inputs>>;

function assess(site: Site, q: Question, data: Inputs, now: number, scope: Scope) {
  const rows = data.answers.get(q.id) ?? [];
  const { stats, citations } = outcomes(rows,site.site_url,site.name);
  const { list, recurring, limited } = fanout(rows);
  const warning = "First 5,000 distinct search and follow-up terms per question, newest answers first.";
  if (limited && !scope.limited.includes(warning)) scope.limited.push(warning);
  const mapping = data.targets.get(q.id);
  const { pages, count } = suggestions(q,data.index,data.matches,[...list.keys()],citations,mapping?.page);
  const state = targetState(now,mapping?.target,mapping?.page,pages.length);
  const ranking = {
    buyer_intent: q.intent * 6, coverage: urgency[state], competitor_only: Math.min(20,stats.competitor_only * 4),
    recurring_terms: Math.min(10,recurring * 2), reported_queries: Math.min(10,count * 2),
    cited_but_lost: stats.cited_but_lost ? 5 : 0,
  };
  const action = state === "supported" && stats.competitor_only
    ? "Read the competing recommendation and compare its supporting facts with this page. Test one verifiable improvement."
    : nextStep[state];
  const item: SummaryRow = { ...q, state, priority: Object.values(ranking).reduce((n,v) => n + v,0),
    action, stats, branch_count: list.size, recurring, matched_queries: count, candidates: pages.length,
    url: mapping?.target.url ?? pages[0]?.url ?? "", target_revision: mapping?.target.revision ?? 0 };
  return { item, pages, ranking, list, target: mapping?.target ?? null, proof: state === "supported" ? mapping?.proof ?? null : null };
}

export const answerCoverage = operation(function* (ctx: ToolCtx, args: Args): Steps<Coverage> {
  const site = yield* getSite(ctx,args);
  const scope = settings(args);
  const state = choice(args.state ?? "all",["all", ...STATES]);
  const limit = integer(args.limit ?? 10,1,25,"Limit");
  const offset = integer(args.offset ?? 0,0,100,"Offset");
  const results = yield* questionsFor(ctx,site.site_url,args,false);
  if (results.length > 100) scope.limited.push("Latest 100 matching active questions. Filter by text or question ID.");
  const questions = results.slice(0,100);
  const data = yield* inputs(ctx,site,questions,scope);
  const now = nowSec();
  const totals: Record<State, number> = { candidate: 0, unmapped: 0, needs_proof: 0, recheck: 0, supported: 0 };
  const all = questions.map(q => assess(site,q,data,now,scope).item);
  for (const row of all) totals[row.state]++;
  const rows = all.filter(row => state === "all" || state === row.state)
    .sort((a,b) => b.priority-a.priority || b.intent-a.intent || a.id.localeCompare(b.id));
  return { ...scope, questions: rows.slice(offset,offset+limit), matched: rows.length, totals, total: questions.length,
    next: rows.length > offset+limit ? offset+limit : null };
});

export const questionBrief = operation(function* (ctx: ToolCtx, args: Args): Steps<Brief> {
  const site = yield* getSite(ctx,args);
  const scope = settings(args);
  const limit = integer(args.limit ?? 10,1,25,"Limit");
  const offset = integer(args.offset ?? 0,0,100000,"Offset");
  const questions = yield* questionsFor(ctx,site.site_url,args,true);
  const data = yield* inputs(ctx,site,questions,scope);
  const { list,pages,...details } = assess(site,questions[0]!,data,nowSec(),scope);
  const terms = branches(list,data.matches);
  if (pages.length > 10) scope.limited.push("Top ten page matches. Inspect the full inventory before selecting.");
  return { ...scope, ...details, pages: pages.slice(0,10), branches: terms.slice(offset,offset+limit),
    next: terms.length > offset+limit ? offset+limit : null };
});
