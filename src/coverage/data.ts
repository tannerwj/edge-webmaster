import * as Effect from "effect/Effect";
import { operation, database, fail } from "../effects/program";
import type { ToolCtx } from "../registry";
import { permitted } from "../signals/store";
import type { DetailRow } from "../signals/model";
import type { Site } from "../sites/model";
import type { Args } from "../sites/store";
import { textField } from "../sites/validate";
import { str } from "../util";
import { brandKey, brandList } from "../visibility/brands";
import type { Page, Question, Scope, Selection, Trace } from "./model";
import { eligibleUrl, targetsFor } from "./targets";
import { normalized, pageIndex, type Matches } from "./matches";

interface Packed extends Omit<Trace,"choices" | "citations" | "searches" | "followups"> {
  choices: string | null;
  citations: string;
  searches: string;
  followups: string;
}

export const questionsFor = operation(function* (ctx: ToolCtx, root: string, args: Args, detail: boolean) {
  const id = detail ? textField(args.prompt_id,"Question ID",80,true) : "";
  const search = textField(args.search,"Filter",250);
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT id,question,topic,market,language,intent,active FROM visibility_prompts
     WHERE site_url=?1 AND ((?2='' AND active=1) OR id=?2)
       AND (?3='' OR instr(lower(question || ' ' || topic),lower(?3))>0 OR id=?3)
     ORDER BY created_at DESC,id LIMIT 101`,
  ).bind(root,id,detail ? "" : search).all<Question>());
  if (detail && !results.length) return yield* fail("Choose a question saved on this website.");
  return results;
});

const traces = operation(function* (ctx: ToolCtx, site: Site, ids: string, scope: Scope) {
  const signature = yield* brandKey(brandList(site));
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `WITH recent AS (
      SELECT id,prompt_id,observed_at,engine,model,channel,citations,searches,followups,
        classification IS ?5 AS current,review->'recommendations' AS choices
      FROM visibility_answers WHERE site_url=?1 AND prompt_id IN (SELECT value FROM json_each(?2))
        AND observed_at>=?3 AND observed_at<?4 ORDER BY observed_at DESC,id LIMIT 2001
    ), sized AS (
      SELECT *,sum(length(cast(citations||searches||followups||coalesce(choices,'') AS blob)))
        OVER (ORDER BY observed_at DESC,id) AS bytes FROM recent
    )
    SELECT id,prompt_id,observed_at,engine,model,channel,current,choices,citations,searches,followups,
      bytes,(SELECT count(*) FROM recent) AS count FROM sized
      WHERE bytes<=8000000 ORDER BY observed_at DESC,id LIMIT 2000`,
  ).bind(site.site_url,ids,scope.since,scope.until,signature).all<Packed & { count: number }>());
  if ((results[0]?.count ?? 0) > results.length) scope.limited.push("Latest " + results.length + " observations across these questions. Narrow the time range or open one question.");
  const groups = new Map<string,Trace[]>();
  for (const row of results) {
    const group = groups.get(row.prompt_id) ?? [];
    group.push({ ...row, choices: row.choices ? JSON.parse(row.choices) : null,
      searches: JSON.parse(row.searches), followups: JSON.parse(row.followups), citations: JSON.parse(row.citations) });
    groups.set(row.prompt_id,group);
  }
  return groups;
});

const catalog = operation(function* (ctx: ToolCtx, root: string, scope: Scope) {
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT url,title,topic,expectation,canonical,revision,json_array_length(evidence) AS proof_count
     FROM site_pages WHERE site_url=?1 ORDER BY observed_at DESC,url LIMIT 1001`,
  ).bind(root).all<Page>());
  if (results.length > 1000) scope.limited.push("Latest 1,000 tracked pages plus assigned targets.");
  return results.slice(0,1000);
});

interface Report { source: string; captured_at: number; period: string; data: string | null }

const snapshots = operation(function* (ctx: ToolCtx, site: Site, scope: Scope) {
  const { search, bing_ai, analytics } = permitted(ctx,site);
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT source,captured_at,summary->>'period' AS period,detail->'tables' AS data FROM site_reports
     WHERE id IN (SELECT (SELECT id FROM site_reports WHERE site_url=?1 AND source=v.key AND property=v.value
       ORDER BY day DESC LIMIT 1) FROM json_each(?2) v) ORDER BY source`,
  ).bind(site.site_url,JSON.stringify({ search, bing_ai, analytics })).all<Report>());
  const tables: Record<string,Record<string,DetailRow[]>> = {};
  for (const { data,...meta } of results) {
    tables[meta.source] = JSON.parse(data ?? "{}");
    scope.sources.push(meta);
  }
  return tables;
});

function reportIndex(root: string, tables: Effect.Success<ReturnType<typeof snapshots>>): Matches {
  const pairs = new Map<string, { url: string; row: DetailRow; from: "google" | "bing" }[]>();
  const queries = new Map<string,number>();
  const traffic = new Map<string, NonNullable<Selection["traffic"]>>();
  function add(from: "google" | "bing", row: DetailRow) {
    const url = str(row.page);
    const key = normalized(str(row.query));
    if (!key || !eligibleUrl(url,root)) return;
    const entries = pairs.get(key) ?? [];
    entries.push({ url,row,from });
    pairs.set(key,entries);
  }
  for (const row of tables.search?.Queries ?? []) add("google",row);
  for (const row of tables.bing_ai?.["Query and page pairs"] ?? []) add("bing",row);
  for (const row of tables.bing_ai?.["Grounding queries"] ?? []) {
    const term = normalized(str(row.query));
    if (term) queries.set(term,(queries.get(term) ?? 0) + Number(row.citations));
  }
  for (const row of tables.analytics?.["Landing pages"] ?? []) {
    const path = str(row.landingPage);
    if (!path.startsWith("/") || path.startsWith("//")) continue;
    const url = root.slice(0,-1) + path;
    if (eligibleUrl(url,root) && typeof row.sessions === "number" && typeof row.key_events === "number")
      traffic.set(url,{ sessions: row.sessions, key_events: row.key_events });
  }
  return { pairs, queries, traffic };
}

export const inputs = operation(function* (ctx: ToolCtx, site: Site, questions: Question[], scope: Scope) {
  const ids = JSON.stringify(questions.map(q => q.id));
  const [pages,answers,targets,reports] = yield* Effect.all([
    catalog(ctx,site.site_url,scope),traces(ctx,site,ids,scope),targetsFor(ctx,site.site_url,questions),snapshots(ctx,site,scope),
  ], { concurrency: 4 });
  const index = pageIndex(site.site_url,pages);
  return { index, answers, targets, matches: reportIndex(site.site_url,reports) };
});
