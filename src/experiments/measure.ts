import { withGoogleReads } from "../google";
import * as Effect from "effect/Effect";
import { operation, type Steps } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { analyticsRows } from "../signals/acquisition";
import { providerReader } from "../signals/collect";
import { dayOffset } from "../signals/period";
import { searchMetrics } from "../signals/search";
import { choice } from "../sites/validate";
import { isRecord, str } from "../util";
import { observations } from "../visibility/answers";
import { RATE_KEYS, sharedRate, type RateKey } from "../visibility/metrics";
import type { Observation } from "../visibility/model";
import type { Measurement, Period, Plan, Sample, Windows } from "./model";

const search = operation(function* (ctx: ToolCtx, site: Site, property: string, plan: Plan, period: Period, url: string): Steps<Sample> {
  const read = providerReader(ctx, "search", property);
  const host = site.site_url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const filter = url ? { dimension: "page", operator: "equals", expression: url } :
    { dimension: "page", operator: "includingRegex", expression: "^" + host };
  const data = yield* read<{ rows: unknown[] }>("query_search_analytics", {
    ...period, dimensions: ["date"], data_state: "final", row_limit: 100, filters: [filter],
    ...(plan.source === "google_ai" && { scope: "generativeAi" }),
  });
  let clicks = 0, impressions = 0;
  const days = new Set<string>();
  for (const row of data.rows) {
    const metrics = searchMetrics(row);
    if (!metrics || !isRecord(row) || !Array.isArray(row.keys)) continue;
    const date = str(row.keys[0]);
    if (date < period.start_date || date > period.end_date || days.has(date)) continue;
    clicks += metrics.clicks;
    impressions += metrics.impressions;
    days.add(date);
  }
  const value = plan.metric === "ctr" ? (impressions ? clicks / impressions : null) : plan.metric === "clicks" ? clicks : impressions;
  return { value: days.size ? value : null, denominator: plan.metric === "ctr" ? impressions : null,
    observations: impressions, days: days.size };
});

const analytics = operation(function* (ctx: ToolCtx, site: Site, property: string, plan: Plan, period: Period, url: string): Steps<Sample> {
  const data = yield* analyticsRows(ctx, property, new URL(site.site_url).hostname, period, ["date"], 100, url ? new URL(url).pathname : "");
  const matches = data.rows.filter(r => typeof r[plan.metric] === "number" && typeof r.date === "string" &&
    r.date >= period.start_date.replaceAll("-", "") && r.date <= period.end_date.replaceAll("-", ""));
  return { value: matches.length ? matches.reduce((sum, r) => sum + Number(r[plan.metric]), 0) : null, denominator: null,
    observations: matches.reduce((sum, r) => sum + Number(r.sessions), 0), days: new Set(matches.map(r => r.date)).size };
});

function timeWindow(period: Period) {
  return { since: Date.parse(period.start_date) / 1000, until: Date.parse(dayOffset(period.end_date, 1)) / 1000 };
}

function eligible(row: Observation, metric: RateKey, brand: string) {
  switch (metric) {
    case "mention_rate": case "citation_rate": return true;
    case "positive_rate": return row.review?.associations.some(a => a.brand === brand);
    case "share": return row.review?.recommendations.length;
    default: return row.review !== null;
  }
}

const visibility = operation(function* (ctx: ToolCtx, site: Site, plan: Plan, windows: Windows): Steps<Measurement> {
  const run = (period: Period) => observations(ctx, site, { ...plan.filters, ...timeWindow(period) });
  const [prior, current] = yield* Effect.all([run(windows.before), run(windows.after)], { concurrency: 4 });
  const metric = choice(plan.metric, RATE_KEYS);
  const match = sharedRate({ ...site, name: plan.brand }, current.rows, prior.rows, metric);
  const sample = (group: typeof match.before): Sample => {
    const rows = group.rows.filter(row => eligible(row, metric, plan.brand));
    return { value: group.value, observations: rows.length, denominator: group.groups,
      days: new Set(rows.map(row => Math.floor(row.observed_at / 86400))).size };
  };
  const warnings: string[] = [];
  if (prior.recheck || current.recheck) warnings.push((prior.recheck + current.recheck) + " answers need review against the current brand list and are excluded.");
  if (prior.next || current.next) warnings.push("One or both periods exceed 500 answers. Use a narrower question or engine filter.");
  if (!match.after.groups) warnings.push("No eligible question, engine, model and channel groups were observed in both periods.");
  if (plan.brand !== site.name && metric !== "citation_rate") warnings.push("The site brand changed since this experiment was designed.");
  return { matched: match.after.groups, excluded: match.excluded, warnings,
    primary: { before: sample(match.before), after: sample(match.after) } };
});

const readMeasurement = operation(function* (ctx: ToolCtx, site: Site, plan: Plan, property: string, windows: Windows): Steps<Measurement> {
  if (plan.source === "visibility") return yield* visibility(ctx, site, plan, windows);
  const read = plan.source === "analytics" ? analytics : search;
  const pair = operation(function* (url: string) {
    const [before, after] = yield* Effect.all([
      read(ctx, site, property, plan, windows.before, url), read(ctx, site, property, plan, windows.after, url),
    ], { concurrency: 4 });
    return { before, after };
  });
  const primary = yield* pair(plan.url);
  const control = plan.control_url ? yield* pair(plan.control_url) : undefined;
  return { primary, control, warnings: [] };
});

export function measure(ctx: ToolCtx, site: Site, plan: Plan, property: string, windows: Windows) {
  const work = readMeasurement(ctx, site, plan, property, windows);
  return plan.source === "visibility" ? work : withGoogleReads(ctx.env, work);
}
