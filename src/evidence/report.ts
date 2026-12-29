import { operation, database, fail, type Steps } from "../effects/program";
import { brandKey, brandList } from "../visibility/brands";
import type { ToolCtx } from "../registry";
import type { ReportData } from "../signals/model";
import type { Finding } from "../signals/search";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { integer } from "../sites/validate";
import { nowSec } from "../util";
import { latest } from "./checks";
import type { Claim, EvidenceReport } from "./model";

const methodology = "Latest check per fact and URL. Support and conflicts count fresh checks only. Independent publishers are reviewer-declared. Matching excerpts may be syndicated. An answer citation alone provides no verification.";

const query = `WITH source AS (
    SELECT fact, count(*) AS checked_urls,max(checked_at) AS latest,
      sum(checked_at<?3) AS stale,
      sum(checked_at>=?3 AND finding='supports' AND relation='owned') AS owned_support,
      count(DISTINCT CASE WHEN checked_at>=?3 AND finding='supports' AND relation='independent' THEN publisher_key END) AS independent_publishers,
      count(DISTINCT CASE WHEN checked_at>=?3 AND finding='supports' AND relation='independent' THEN excerpt_key END) AS distinct_excerpts,
      sum(checked_at>=?3 AND finding='contradicts') AS conflicts
    FROM site_source_checks c WHERE c.site_url=?1 AND ${latest} GROUP BY fact
  ), disputes AS (
    SELECT j.value->>'fact' AS entry, count(DISTINCT a.id) AS flagged_answers,min(a.id) AS example_id
    FROM visibility_answers a JOIN json_each(a.review,'$.fact_issues') j WHERE a.site_url=?1 AND a.classification IS ?4 GROUP BY entry
  )
  SELECT f.value AS fact,coalesce(s.checked_urls,0) AS checked_urls,s.latest,coalesce(s.stale,0) AS stale,
    coalesce(s.owned_support,0) AS owned_support,coalesce(s.independent_publishers,0) AS independent_publishers,
    coalesce(s.distinct_excerpts,0) AS distinct_excerpts,coalesce(s.conflicts,0) AS conflicts,
    coalesce(d.flagged_answers,0) AS flagged_answers,d.example_id
  FROM json_each(?2) f LEFT JOIN source s ON f.value=s.fact LEFT JOIN disputes d ON f.value=d.entry ORDER BY f.key`;

const report = operation(function* (ctx: ToolCtx, site: Site, freshness_days: number): Steps<EvidenceReport> {
  const as_of = nowSec();
  const classification = yield* brandKey(brandList(site));
  const { results } = yield* database(() => ctx.env.DB.prepare(query)
    .bind(site.site_url, JSON.stringify(site.profile.facts), as_of - freshness_days * 86400,classification).all<Claim>());
  return { claims: results, as_of, freshness_days, methodology };
});

export const claimReport = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  return yield* report(ctx, site, integer(args.freshness_days ?? 90, 1, 730, "Freshness in days"));
});

export function gaps(item: Claim): Finding[] {
  const base = { query: item.fact };
  if (item.conflicts) return [{ ...base, kind: "contradiction", title: "Resolve contradictory evidence", priority: 92,
    evidence: item.conflicts + " recent source checks contradict this saved fact.",
    action: "Check the current product, original documentation and disputed sources. Revise an outdated fact before publishing." }];
  if (item.stale) return [{ ...base, kind: "expired", title: "Recheck aging evidence", priority: 58,
    evidence: item.stale + " source checks are older than 90 days.", action: "Verify the latest source text and record a new check." }];
  if (!item.owned_support) return [{ ...base, kind: "missing_proof", title: "Find primary evidence", priority: item.flagged_answers ? 82 : 40,
    evidence: "No fresh supporting page from this site has been recorded.",
    action: "Check the first-party documentation. Verify the claim directly and record a public source if available." }];
  return [];
}

export const evidenceSnapshot = operation(function* (ctx: ToolCtx, site: Site): Steps<ReportData> {
  if (!site.profile.facts.length) return yield* fail("Add a verified fact in the site profile before collecting evidence.");
  const { claims } = yield* report(ctx, site, 90);
  return {
    period: "Latest checks · 90-day freshness", coverage: methodology,
    metrics: { claims: claims.length, missing_primary: claims.filter(c => !c.owned_support).length,
      conflicting_claims: claims.filter(c => c.conflicts).length, stale_checks: claims.reduce((n, c) => n + c.stale, 0) },
    tables: { Claims: claims.map(({ fact, owned_support, independent_publishers, distinct_excerpts, conflicts, stale, flagged_answers }) =>
      ({ fact, owned_support, independent_publishers, distinct_excerpts, conflicts, stale, flagged_answers })) },
    findings: claims.flatMap(gaps),
  };
});
