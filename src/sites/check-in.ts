import * as Effect from "effect/Effect";
import { operation, database } from "../effects/program";
import { targetCounts } from "../coverage/targets";
import { taskPreview } from "../tasks/read";
import { dueExperiments } from "../experiments/due";
import type { ToolCtx } from "../registry";
import { siteBriefs } from "../signals/brief";
import type { Brief, Opportunity } from "../signals/model";
import { activity, summarize } from "../signals/portfolio";
import { nowSec } from "../util";
import { siteTool } from "./definition";
import { setupFor } from "./readiness";
import { getSite, type Args } from "./store";
import { integer } from "./validate";

interface RecordedChange {
  id: string;
  title: string;
  kind: string;
  occurred_at: number;
  recorded_at: number;
  url_count: number;
}

const recent = operation(function* (ctx: ToolCtx, site: string, since: number) {
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT id,kind,title,occurred_at,recorded_at,json_array_length(urls) AS url_count
     FROM site_changes WHERE site_url=?1 AND recorded_at>=?2 ORDER BY recorded_at DESC,id LIMIT 6`,
  ).bind(site, since).all<RecordedChange>());
  const counts = yield* database(() => ctx.env.DB.prepare(
    `SELECT (SELECT count(*) FROM visibility_answers WHERE site_url=?1 AND created_at>=?2) AS new_answers,
      (SELECT count(*) FROM visibility_prompts WHERE site_url=?1 AND created_at>=?2) AS new_questions`,
  ).bind(site, since).first<{ new_answers: number; new_questions: number }>());
  return { ...counts, changes: results.slice(0, 5), more_changes: results.length > 5 };
});

function freshness(brief: Brief, since: number, cutoff: number) {
  const rows = new Map(brief.reports.map(row => [row.source, row]));
  const updates = brief.reports.filter(r => r.captured_at >= since).map(r => r.source);
  const stale = brief.reports.filter(r => r.captured_at < cutoff).map(r => r.source);
  const missing = brief.available.filter(key => !rows.has(key));
  const snapshots = brief.reports.map(({ source, period, captured_at, id, metrics, previous }) =>
    ({ source, id, captured_at, period, metrics, previous }));
  return { updates, stale, missing, snapshots };
}

function finding({ source, id, priority, status, task_id, title, evidence, action, url, query }: Opportunity) {
  return { source, id, priority, status, task_id, title: title.slice(0, 160), evidence: evidence.slice(0, 300),
    action: action.slice(0, 300), url: url && url.length <= 512 ? url : undefined, query: query?.slice(0, 200) };
}

const checkIn = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const { site_url, profile, name, properties, revision } = site;
  const now = nowSec();
  const since = integer(args.since ?? now - 86400, 0, now + 60, "Since (Unix seconds)");
  const hours = integer(args.stale_hours ?? 72, 1, 8760, "Report age in hours");
  const [briefs, stats, due, updates, setup, tasks, answer_map] = yield* Effect.all([
    siteBriefs(ctx, [site]), activity(ctx, [site]), dueExperiments(ctx, [site]), recent(ctx, site_url, since), setupFor(ctx, site), taskPreview(ctx, site), targetCounts(ctx,site_url,now),
  ], { concurrency: 4 });
  const brief = briefs[0]!;
  const work = summarize(brief, stats.get(site_url)!, due.get(site_url) ?? 0);
  return {
    site_url, name, revision, goal: profile.goal, audience: profile.audience, offering: profile.offering, market: profile.market,
    access: { scope: ctx.scope, mode: ctx.mode ?? "direct", properties, can_link: setup.can_link },
    since, next_since: now, activity: updates, work, tasks, answer_map, opportunities: brief.opportunities.slice(0, 3).map(finding),
    reports: { stale_hours: hours, ...freshness(brief, since, now - hours * 3600) },
    setup: { coverage: setup.coverage, missing: setup.missing_context, next: setup.next },
    coverage: "Stored evidence only. Since is inclusive by recording time. Deduplicate changes by ID. Check periods and coverage with get_report. Freshness measures collection time. The top three findings include work already in progress.",
  };
});

export const checkInTool = siteTool("check_in",
  "Start a session on a saved website. Returns goals, allowed properties, changes, priorities, task claims, answer map coverage, pending decisions, due reports and comparable metrics in one local read. Pass next_since as since on your next visit. No provider calls.",
  checkIn, { since: { type: "integer" }, stale_hours: { type: "integer", minimum: 1, maximum: 8760 } });
