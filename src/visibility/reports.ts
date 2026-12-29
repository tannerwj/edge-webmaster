import * as Effect from "effect/Effect";
import { operation, database, fail, type Steps } from "../effects/program";
import { targetCounts } from "../coverage/targets";
import type { ToolCtx } from "../registry";
import { getSite, type Args } from "../sites/store";
import { choice, integer, textField } from "../sites/validate";
import type { Site } from "../sites/model";
import { nowSec } from "../util";
import type { ReportData } from "../signals/model";
import type { Finding } from "../signals/search";
import { observations } from "./answers";
import { canonicalSource } from "./extract";
import { analyze, matchedCohorts, type Analysis } from "./metrics";
import type { PublisherInput } from "./model";

export const SECTIONS = ["overview", "brands", "engines", "prompts", "urls", "domains", "fact_issues", "searches", "followups", "trend", "dashboard"] as const;

const analyzeSite = operation(function* (ctx: ToolCtx, site: Site, args: Args) {
  const { rows, next, recheck } = yield* observations(ctx, site, args);
  const { results } = yield* database(() => ctx.env.DB.prepare(
    "SELECT url,effort,cost,note FROM visibility_sources WHERE site_url=?1 ORDER BY updated_at DESC LIMIT 1000",
  ).bind(site.site_url).all<PublisherInput>());
  return { ...analyze(site, rows, results), recheck, limited: next !== null };
});

const methodology = "Latest 500 matching observations. Excludes answers needing a brand recheck. Citations and mentions use all answers. Recommendations use reviewed answers, including explicit none. Unreviewed is unknown. Co-occurrence does not establish influence.";

export const visibilityReport = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const report = yield* analyzeSite(ctx, site, args);
  const section = choice(args.section ?? "overview", SECTIONS);
  const offset = integer(args.offset ?? 0, 0, 100000, "Offset");
  const limit = integer(args.limit ?? 20, 1, 100, "Limit");
  const header = { summary: report.summary, source_count: report.source_count, limited: report.limited, recheck:report.recheck, methodology };
  if (section === "overview") {
    return { ...header, brands: report.brands.slice(0, 10), engines: report.engines.slice(0, 10),
      top_sources: report.urls.slice(0, 5), opportunities: visibilityFindings(report).slice(0, 5) };
  }
  if (section === "dashboard") return {
    ...report, methodology, opportunities: visibilityFindings(report).slice(0, 10), prompts: report.prompts.slice(0, 100), urls: report.urls.slice(0, 100),
    fact_issues: report.fact_issues.slice(0, 100), trend: report.trend.slice(-90),
  };
  if (section === "urls") {
    const sort = choice(args.sort ?? "score", ["score", "cost", "citations"]);
    if (sort === "cost") report.urls.sort((a, b) => (b.score_per_cost ?? -1) - (a.score_per_cost ?? -1));
    if (sort === "citations") report.urls.sort((a, b) => b.citations - a.citations);
  }
  const items = report[section];
  return { ...header, section, total: items.length, items: items.slice(offset, offset + limit) };
});

export const compareVisibility = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const days = integer(args.days ?? 28, 1, 180, "Days");
  const end = integer(args.until ?? nowSec() + 1, 2 * days * 86400, Number.MAX_SAFE_INTEGER, "End time");
  const middle = end - days * 86400;
  const start = middle - days * 86400;
  const [current, previous] = yield* Effect.all([
    observations(ctx, site, { ...args, since: middle, until: end }),
    observations(ctx, site, { ...args, since: start, until: middle }),
  ], { concurrency: 4 });
  return {
    start, middle, end, days, recheck: current.recheck+previous.recheck, limited: Boolean(current.next || previous.next),
    ...matchedCohorts(site, current.rows, previous.rows),
    methodology: "Equal weight per shared prompt, engine, model and collection method. Recommendation rates require reviewed observations in both windows. End time is exclusive.",
  };
});

export const scorePublisher = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const url = canonicalSource(textField(args.url, "Source URL", 2048, true));
  const effort = integer(args.effort, 1, 5, "Effort");
  const cost = args.cost ?? null;
  if (cost !== null && (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0 || cost > 1e8))
    return yield* fail("Provide a nonnegative estimated cost or leave it blank.");
  const note = textField(args.note, "Source note", 500);
  const seen = yield* database(() => ctx.env.DB.prepare(
    "SELECT 1 FROM visibility_answers WHERE site_url=?1 AND EXISTS (SELECT 1 FROM json_each(citations) WHERE value=?2) LIMIT 1",
  ).bind(site.site_url, url).first());
  if (!seen) return yield* fail("Use a citation from a saved answer for this site.");
  yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO visibility_sources (site_url,url,effort,cost,note,updated_at) VALUES (?1,?2,?3,?4,?5,?6)
     ON CONFLICT(site_url,url) DO UPDATE SET effort=excluded.effort,cost=excluded.cost,note=excluded.note,updated_at=excluded.updated_at`,
  ).bind(site.site_url, url, effort, cost, note, nowSec()).run());
  return { url, effort, cost, note };
});

export function visibilityFindings(report: Analysis) {
  const findings: Finding[] = [];
  for (const { fact, claim, engine } of report.fact_issues.slice(0, 5)) {
    findings.push({ kind: "fact_review", priority: 90, query: fact, title: "Verify a disputed claim",
      evidence: `${engine} said “${claim}”. A reviewer flagged this against the saved fact.`,
      action: "Check the current product documentation and the cited sources before proposing a correction." });
  }
  const gaps = report.prompts.filter(p => p.intent >= 3 && p.reviewed >= 2 && !p.recommendations && p.alternatives.length);
  for (const prompt of gaps.slice(0, 10)) {
    findings.push({ kind: "recommendation_gap", title: "Investigate a competitor recommendation", query: prompt.question,
      evidence: `${prompt.alternatives[0]!.label} appeared in ${prompt.alternatives[0]!.count} recommendations. Your brand received none in ${prompt.reviewed} reviewed answers.`,
      priority: Math.min(95, 30 + prompt.intent * 8 + prompt.reviewed * 2),
      action: "Read the original answers and sources. Check which requirements the competitor meets and verify whether your product also meets them." });
  }
  const sources = report.urls.filter(row => !row.own && row.reviewed >= 2 && row.co_recommendations.length &&
    !row.own_recommendations);
  for (const row of sources.slice(0, 6)) {
    findings.push({ kind: "publisher", title: "Review a frequently cited source", url: row.url, priority: row.score,
      evidence: `Cited in ${row.citations} answers across ${row.reach} prompts. Appears alongside recommendations for ${row.co_recommendations[0]!.label}.`,
      action: "Read the source for missing or outdated information. Document any evidence for a useful editorial correction." });
  }
  return [...new Map(findings.map(f => [f.query ?? f.url, f])).values()].sort((a, b) => b.priority - a.priority);
}

export const visibilitySnapshot = operation(function* (ctx: ToolCtx, site: Site): Steps<ReportData> {
  const [result,targets] = yield* Effect.all([analyzeSite(ctx, site, {}),targetCounts(ctx,site.site_url)], { concurrency: 4 });
  const s = result.summary;
  if (!s.answers && result.recheck) return yield* fail("Review pending answers against the current brand list before saving a baseline.");
  if (!s.answers) return yield* fail("Add an answer in AI visibility before saving a baseline.");
  return {
    period: "Latest " + s.answers + " observations", coverage: methodology + " Captured for " + site.name + ". Excluded " + result.recheck + " pending rechecks. Page selections cover all active questions at collection time.",
    metrics: { citation_rate: s.citation_rate, mention_rate: s.mention_rate, recommendation_rate: s.recommendation_rate,
      recheck_targets: targets?.recheck ?? null, supported_questions: targets?.supported ?? null,
      first_rate: s.first_rate, answers: s.answers, reviewed: s.reviewed, fact_issues: s.discrepancies },
    tables: {
      Brands: result.brands.slice(0, 25).map(b => ({ brand: b.brand, mentions: b.mentions, recommendations: b.recommendations,
        first: b.first, recommendation_rate: b.recommendation_rate, share: b.share })),
      Sources: result.urls.slice(0, 30).map(u => ({ url: u.url, citations: u.citations, prompts: u.reach, priority: u.score })),
    },
    findings: visibilityFindings(result),
  };
});
