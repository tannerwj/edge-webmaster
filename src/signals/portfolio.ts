import * as Effect from "effect/Effect";
import { operation, database, type Steps } from "../effects/program";
import { brandKey, brandList } from "../visibility/brands";
import { emptyCounts, taskCounts } from "../tasks/read";
import { dueExperiments } from "../experiments/due";
import { obj, type ToolCtx, type ToolDef } from "../registry";
import { listSites, type Args } from "../sites/store";
import { integer } from "../sites/validate";
import { siteBriefs } from "./brief";
import { SOURCES, type Brief, type Focus, type Portfolio, type PortfolioItem, type Source } from "./model";

type Recent = Pick<PortfolioItem, "tasks" | "queue" | "approvals" | "unreviewed" | "last_change" | "site_url">;

const signatures = operation(function* (ctx: ToolCtx, urls: string[]) {
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT site_url,name,profile->'aliases' AS aliases,profile->'competitors' AS competitors FROM sites
     WHERE site_url IN (SELECT value FROM json_each(?1))`,
  ).bind(JSON.stringify(urls)).all<{site_url:string;name:string;aliases:string;competitors:string}>());
  const hashes = yield* Effect.forEach(results, operation(function* (row) {
    const profile = { aliases: JSON.parse(row.aliases), competitors:JSON.parse(row.competitors) };
    return [row.site_url,yield* brandKey(brandList({ name:row.name,profile }))] as const;
  }), { concurrency: 4 });
  return new Map(hashes);
});

export const activity = operation(function* (ctx: ToolCtx, sites: Pick<PortfolioItem, "site_url" | "properties">[]) {
  const keys = yield* signatures(ctx,sites.map(s=>s.site_url));
  const roots = Object.fromEntries(sites.map(s => [s.site_url, { properties:s.properties, signature:keys.get(s.site_url) }]));
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT s.key AS site_url,
     (SELECT count(*) FROM site_actions a WHERE a.site_url=s.key
       AND (a.status='uncertain' OR (a.status='sending' AND a.updated_at<=unixepoch()-600)
         OR (a.status='pending' AND a.expires_at>unixepoch()))
       AND (?2 OR a.property=json_extract(s.value,'$.properties.' || a.provider))) AS approvals,
     (SELECT count(*) FROM visibility_answers a WHERE a.site_url=s.key AND (a.review IS NULL OR a.classification IS NOT (s.value->>'signature'))) AS unreviewed,
     (SELECT max(occurred_at) FROM site_changes c WHERE c.site_url=s.key) AS last_change
     FROM json_each(?1) s`,
  ).bind(JSON.stringify(roots), ctx.administrator ? 1 : 0).all<Omit<Recent, "tasks" | "queue">>());
  const counts = yield* taskCounts(ctx, sites);
  return new Map(results.map(r => {
    const queue = counts.get(r.site_url) ?? emptyCounts;
    return [r.site_url, { ...r, tasks: queue.active, queue }];
  }));
});

function needsReview(item: PortfolioItem["unreviewed"]): Focus {
  return { priority: 62, kind: "review", title: "Review AI answers", reason: item + " awaiting review",
    next_read: "sites.list_answers", page: "visibility/answers?unreviewed=1" };
}

function collection(sources: Source[], failed: boolean): Focus {
  return { priority: failed ? 88 : 75, kind: failed ? "retry" : "due",
    title: failed ? "Resolve a failed collection" : "Collect due reports",
    reason: sources.map(s => SOURCES[s].name).join(", "), next_read: "sites.get_brief", page: "reports" };
}

function nextTask(queue: Recent["queue"]): Focus {
  const pending = queue.review + queue.blocked;
  return { priority: pending ? 87 : queue.ready ? 70 : 25, kind: "task", next_read: "sites.list_tasks", page: "tasks",
    title: pending ? "Review task handoffs" : queue.ready ? "Pick up a website task" : "Check work in progress",
    reason: queue.ready + " ready · " + queue.claimed + " claimed · " + pending + " need a decision" };
}

function nextStep(brief: Brief, due: Source[], failed: Source[], { unreviewed, approvals, queue }: Recent, experiments: number): Focus {
  const options: Focus[] = [];
  if (queue.active) options.push(nextTask(queue));
  if (approvals) options.push({ priority: 89, kind: "approval", title: "Review submissions",
    reason: approvals + " awaiting an owner decision", next_read: "sites.list_actions", page: "actions" });
  if (experiments) options.push({ priority: 83, kind: "experiment", title: "Measure completed windows",
    reason: experiments + " ready for measurement", next_read: "sites.list_experiments", page: "experiments" });
  if (failed.length) options.push(collection(failed, true));
  if (due.length) options.push(collection(due, false));
  if (unreviewed) options.push(needsReview(unreviewed));
  const item = brief.opportunities.find(o => !o.task_id);
  if (item) options.push({
    priority: item.priority, kind: item.kind === "threshold" ? "alert" : "opportunity",
    title: item.title.slice(0, 140), reason: item.evidence.slice(0, 250), next_read: "sites.get_brief", page: "opportunities",
  });
  if (!brief.reports.length) options.push({
    priority: 45, kind: "baseline", title: "Establish a baseline", reason: "No saved reports in scope.",
    next_read: "sites.get_context", page: "reports",
  });
  return options.sort((a, b) => b.priority - a.priority)[0] ?? {
    priority: 0, kind: "current", title: "No open findings", reason: "Check the latest reports and monitoring coverage.",
    next_read: "sites.get_brief", page: "overview",
  };
}

export function summarize(brief: Brief, recent: Recent, experiments: number) {
  const due = brief.watches.filter(w => w.due).map(w => w.source);
  const failed = brief.watches.filter(w => w.last_failure).map(w => w.source);
  return {
    ...recent, due, failed, experiments, alerts: brief.opportunities.filter(o => o.kind === "threshold").length,
    reports: brief.reports.length, monitors: brief.watches.length, active: brief.opportunities.length,
    latest_report: Math.max(0, ...brief.reports.map(r => r.captured_at)) || null,
    focus: nextStep(brief, due, failed, recent, experiments),
  };
}

function rollup(items: PortfolioItem[]) {
  return items.reduce((total, s) => ({
    tasks: total.tasks + s.tasks, approvals: total.approvals + s.approvals, alerts: total.alerts + s.alerts, experiments: total.experiments + s.experiments, due: total.due + s.due.length, active: total.active + s.active,
    unreviewed: total.unreviewed + s.unreviewed, failed: total.failed + s.failed.length,
  }), { tasks: 0, approvals: 0, alerts: 0, experiments: 0, due: 0, active: 0, unreviewed: 0, failed: 0 });
}

const portfolio = operation(function* (ctx: ToolCtx, args: Args): Steps<Portfolio> {
  const limit = integer(args.limit ?? 12, 1, 25, "Limit");
  const { sites, next } = yield* listSites(ctx, { limit, after: args.after });
  const [briefs, recent, ready] = yield* Effect.all([siteBriefs(ctx, sites), activity(ctx, sites), dueExperiments(ctx, sites)], { concurrency: 4 });
  const items = sites.map((site, i) => ({
    ...site, ...summarize(briefs[i]!, recent.get(site.site_url)!, ready.get(site.site_url) ?? 0),
  })).sort((a, b) => b.focus.priority - a.focus.priority || a.site_url.localeCompare(b.site_url));
  return { sites: items, totals: rollup(items), next: next ?? null,
    coverage: "Ranked within this page of authorized sites. Pass next as after until null. Totals are page-local. Reports reflect current mappings and grants." };
});

export const portfolioTool: ToolDef = {
  name: "sites_portfolio", namespace: "sites", write: false,
  description: "Prioritize work across authorized sites. Returns open alerts, due reports, recent changes and a suggested next read for each. No provider calls. Follow next with after.",
  inputSchema: obj({ after: { type: "string" }, limit: { type: "integer", maximum: 25 } }),
  handler: portfolio,
};
