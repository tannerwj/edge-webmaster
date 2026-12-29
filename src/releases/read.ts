import { operation, database, fail, type Steps } from "../effects/program";
import { pageSources } from "../pages/sources";
import type { PageDetails, PageScope } from "../pages/model";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, integer, textField } from "../sites/validate";
import { RESULTS, STAGES, type Checked, type Release, type ReleaseView } from "./model";
import { RULES } from "./rules";

interface Header extends Omit<Release, "complete"> { complete: number; summary: string }
const fields = "id,site_url,external_id,label,stage,prefix,complete,observed_at,created_at,baseline_id,change_id,summary";

function expand({ summary, complete, ...row }: Header): Release {
  return { ...row, complete: !!complete, ...JSON.parse(summary) };
}

export const listReleases = operation(function* (ctx: ToolCtx, args: Args) {
  const { site_url } = yield* getSite(ctx, args);
  const stage = args.stage ? choice(args.stage, STAGES) : "";
  const limit = integer(args.limit ?? 15, 1, 50, "Limit");
  const offset = integer(args.offset ?? 0, 0, 1e6, "Offset");
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT ${fields} FROM release_checks WHERE site_url=?1 AND (?2='' OR stage=?2)
      ORDER BY observed_at DESC,created_at DESC,rowid DESC LIMIT ?3 OFFSET ?4`,
  ).bind(site_url, stage, limit + 1, offset).all<Header>());
  return { checks: results.slice(0, limit).map(expand), next: results.length > limit ? offset + limit : null };
});

export const saved = operation(function* (ctx: ToolCtx, site: string, id: string) {
  const row = yield* database(() => ctx.env.DB.prepare("SELECT " + fields + " FROM release_checks WHERE site_url=?1 AND id=?2")
    .bind(site, id).first<Header>());
  if (!row) return yield* fail("No matching release check for this site.");
  const { results } = yield* database(() => ctx.env.DB.prepare("SELECT detail FROM release_pages WHERE site_url=?1 AND check_id=?2 ORDER BY url")
    .bind(site, id).all<{ detail: string }>());
  const pages: Checked[] = results.map(entry => JSON.parse(entry.detail));
  return { check: expand(row), pages };
});

const exposure = operation(function* (ctx: ToolCtx, site: Site, pages: Checked[]) {
  const targets = new Map<string, PageDetails>();
  for (const { url } of pages) targets.set(url, { url, inventory: null, metrics: {}, checks: {}, latest_change: null, priority: 0, issues: [] });
  const scope: PageScope = { reports: [], coverage: "", limited: [] };
  yield* pageSources(ctx, site, url => targets.get(url), scope, "");
  const enriched = pages.map(p => ({ ...p, metrics: targets.get(p.url)!.metrics }));
  const score = (p: typeof enriched[number]) => {
    const m = p.metrics;
    return Number(!!m.key_events) * 500 + Number(!!m.cited_answers) * 100 + (p.expected?.intent ?? 0) * 10 +
      Math.log10(1 + (m.clicks ?? 0) + (m.google_ai_clicks ?? 0) + (m.sessions ?? 0));
  };
  enriched.sort((a,b) => RESULTS.indexOf(a.outcome) - RESULTS.indexOf(b.outcome) || score(b) - score(a) || a.url.localeCompare(b.url));
  return { enriched, reports: scope.reports };
});

export function pagination(args: Args) {
  return { offset: integer(args.offset ?? 0, 0, 1000, "Offset"), limit: integer(args.limit ?? 8, 1, 50, "Limit"),
    filter: args.outcome ? choice(args.outcome, RESULTS) : "" };
}

export const view = operation(function* (ctx: ToolCtx, site: Site, check: Release, pages: Checked[], args: Args): Steps<ReleaseView> {
  const { offset, limit, filter } = pagination(args);
  const matches = pages.filter(p => !filter || p.outcome === filter);
  const { enriched, reports } = yield* exposure(ctx, site, matches);
  const results = enriched.slice(offset, offset + limit);
  const rules = [...new Set(results.flatMap(p => [...p.issues, ...p.resolved, ...p.unverified]))];
  return {
    check, results, reports, matched: matches.length, next: offset + limit < matches.length ? offset + limit : null,
    guidance: Object.fromEntries(rules.map(code => [code, RULES[code]])),
    coverage: "User-supplied observations only. Checks do not prove deployment or indexing. Optional fields are evaluated when supplied. " +
      "Severity first, then recent authorized evidence and inventory intent. Metrics are joined at read time and may postdate this check. " +
      "Citations sample the latest 500 answers. Missing metrics are unknown." +
      (check.complete ? " Missing pages compare the declared prefix to public inventory URLs marked index." : " Omitted pages were not evaluated."),
  };
});

export const getRelease = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const { check, pages } = yield* saved(ctx, site.site_url, textField(args.id, "Check ID", 80, true));
  return yield* view(ctx, site, check, pages, args);
});
