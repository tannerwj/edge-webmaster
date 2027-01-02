import { operation, database, fail } from "../effects/program";
import { obj, type ToolCtx } from "../registry";
import { siteTool } from "../sites/definition";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, integer, listField, textField } from "../sites/validate";
import { nowSec } from "../util";
import { CONDITIONS, ruleFor } from "./monitoring";
import { MONITOR_DAYS, SOURCES, type RefreshResult, type Source } from "./model";
import { collectOne, exactProperty, permitted } from "./store";

const keys = Object.keys(SOURCES) as Source[];

const monitor = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const source = choice(args.source, keys);
  const property = exactProperty(permitted(ctx, site), source);
  const days = integer(args.every_days, 1, 90, "Frequency in days");
  const rule = ruleFor(source, args.rule);
  const prior = textField(args.id, "Existing monitor ID", 80);
  const row = yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO site_monitors(id,site_url,source,property,every_days,rule,updated_at)
     SELECT ?1,?2,?3,?4,?5,?6,?7 WHERE EXISTS (SELECT 1 FROM sites WHERE site_url=?2 AND revision=?9)
       AND (?8='' OR EXISTS (SELECT 1 FROM site_monitors WHERE id=?8 AND site_url=?2 AND source=?3 AND property=?4))
     ON CONFLICT(site_url,source,property) DO UPDATE SET id=excluded.id,every_days=excluded.every_days,
       rule=excluded.rule,updated_at=excluded.updated_at WHERE site_monitors.id=?8 RETURNING id,source,every_days`,
  ).bind(crypto.randomUUID(), site.site_url, source, property, days, rule ? JSON.stringify(rule) : null,
    nowSec(), prior, site.revision).first());
  if (!row) return yield* fail("The site or its monitor changed. Reload the brief and retry with the latest ID.");
  return { ...row, rule };
});

const setupMonitors = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const access = permitted(ctx, site);
  const targets = keys.flatMap(source => access[source] && MONITOR_DAYS[source]
    ? [{ id: crypto.randomUUID(), source, property: access[source], days: MONITOR_DAYS[source] }] : []);
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO site_monitors(id,site_url,source,property,every_days,updated_at)
     SELECT value->>'id',?1,value->>'source',value->>'property',value->>'days',unixepoch()
     FROM json_each(?2) WHERE EXISTS (SELECT 1 FROM sites WHERE site_url=?1 AND revision=?3)
     ON CONFLICT(site_url,source,property) DO NOTHING RETURNING source`,
  ).bind(site.site_url, JSON.stringify(targets), site.revision).all<{ source: Source }>());
  const created = results.map(row => row.source);
  const current = yield* getSite(ctx, args);
  if (current.revision !== site.revision) return yield* fail("The site changed. Review its monitors in sites.get_brief and retry.");
  return { site_url: site.site_url, created, preserved: targets.map(t => t.source).filter(s => !created.includes(s)),
    next_step: "Check sites.get_brief for actual schedules. Run sites.refresh_due at daily check-ins. This plan does not run by itself." };
});

const removeMonitor = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const source = choice(args.source, keys);
  const property = exactProperty(permitted(ctx, site), source);
  const row = yield* database(() => ctx.env.DB.prepare(
    "DELETE FROM site_monitors WHERE site_url=?1 AND source=?2 AND property=?3 AND id=?4 RETURNING id",
  ).bind(site.site_url, source, property, textField(args.id, "Monitor ID", 80, true)).first());
  if (!row) return yield* fail("Choose a current monitor for this site.");
  return row;
});

const attempt = operation(function* (ctx: ToolCtx, site: Site, source: Source, property: string) {
  const now = nowSec();
  const lease = yield* database(() => ctx.env.DB.prepare(
    `UPDATE site_monitors SET last_attempt=?4,lease_until=?4+300
     WHERE site_url=?1 AND source=?2 AND property=?3 AND lease_until<=?4
       AND EXISTS (SELECT 1 FROM sites WHERE site_url=?1 AND revision=?5)
       AND NOT EXISTS (SELECT 1 FROM site_reports r WHERE r.site_url=?1 AND r.source=?2 AND r.property=?3
         AND r.day>date(?4,'unixepoch','-' || site_monitors.every_days || ' days'))
     RETURNING id`,
  ).bind(site.site_url, source, property, now, site.revision).first<{ id: string }>());
  if (!lease) return null;
  const result = yield* collectOne(ctx, site, source, property);
  yield* database(() => ctx.env.DB.prepare(
    "UPDATE site_monitors SET last_failure=?2,lease_until=?3 WHERE id=?1 AND last_attempt=?4",
  ).bind(lease.id, result.error ?? null, result.error ? nowSec() + 900 : 0, now).run());
  return result;
});

const refreshDue = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const permissions = permitted(ctx, site);
  const limit = integer(args.limit ?? 3, 1, keys.length, "Limit");
  const selected = listField(args.sources ?? Object.keys(permissions), "sources", keys.length, 20).map(v => choice(v, keys));
  const targets = selected.map(source => ({ source, property: exactProperty(permissions, source) }));
  const results: RefreshResult[] = [];
  for (const { source, property } of targets) {
    const result = yield* attempt(ctx, site, source, property);
    if (result) results.push(result);
    if (results.length === limit) break;
  }
  return { site_url: site.site_url, results, reached_limit: results.length === limit };
});

const source = { type: "string", enum: keys };
const id = { type: "string" };
const every_days = { type: "integer", minimum: 1, maximum: 90 };
const rule = obj({ metric: id, condition: { ...id, enum: CONDITIONS }, threshold: { type: "number" } },
  ["metric", "condition", "threshold"]);

export const watchTools = [
  siteTool("setup_monitors", "Add missing collection plans for granted links. Daily search, analytics and bing. Weekly indexnow and speed. Preserves existing schedules and alerts. Idempotent. Call refresh_due to collect.",
    setupMonitors, {}, [], true),
  siteTool("set_monitor", "Plan a recurring report every 1–90 UTC days. Optional threshold rule on a metric. Rates use fractions. Relative changes use percentages. Pass the current ID to replace a plan. Collection requires refresh_due.",
    monitor, { source, every_days, rule, id }, ["source", "every_days"], true),
  siteTool("remove_monitor", "Remove a collection plan and its alert. Keeps saved reports.",
    removeMonitor, { source, id }, ["source", "id"], true),
  siteTool("refresh_due", "Collect due reports only. Skips recent snapshots and concurrent attempts. Returns up to 3 attempts by default. Does not use paid answer APIs.",
    refreshDue, { sources: { type: "array", items: source }, limit: { type: "integer" } }, [], true),
];
