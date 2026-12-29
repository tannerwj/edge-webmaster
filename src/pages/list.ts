import * as Effect from "effect/Effect";
import { operation, database, type Steps } from "../effects/program";
import { pageTargets } from "../coverage/targets";
import { applyLive } from "../releases/live";
import { taskPreview } from "../tasks/read";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, integer, sitePage, textField } from "../sites/validate";
import { latestChecks } from "./checks";
import { pageIssues } from "./issues";
import { PAGE_ORDERS, PAGE_VIEWS, type PageDetails, type PageListing, type PageScope, type PageSummary, type PageView } from "./model";
import { linkDetail, records } from "./records";
import { pageSources } from "./sources";

function emptyPage(url: string): PageDetails {
  return { url, inventory: null, metrics: {}, latest_change: null, checks: {}, issues: [], priority: 0 };
}

function include(map: Map<string, PageDetails>, exact: string, scope: PageScope) {
  return (url: string) => {
    if (exact && url !== exact) return;
    const known = map.get(url);
    if (known) return known;
    if (map.size >= 4000) {
      if (!scope.limited.includes("4,000 URLs")) scope.limited.push("4,000 URLs");
      return;
    }
    const created = emptyPage(url);
    map.set(url, created);
    return created;
  };
}

const inventory = operation(function* (ctx: ToolCtx, site: Site, exact: string = "") {
  const map = new Map<string, PageDetails>();
  const scope: PageScope = { reports: [], limited: [],
    coverage: "Latest authorized report samples, supplied page records, inspections, recent changes and answer citations. Missing rows are unknown. Dates and attribution vary by source." };
  const use = include(map, exact, scope);
  if (exact) use(exact);
  const [pages, checks, linked] = yield* Effect.all([
    records(ctx, site.site_url, 1000, exact), latestChecks(ctx, site, exact), linkCoverage(ctx, site.site_url),
  ], { concurrency: 4 });
  if (pages.limited) scope.limited.push("Latest 1,000 inventory entries");
  if (checks.limited) scope.limited.push("Latest 500 inspections");
  for (const row of pages.rows) use(row.url)!.inventory = row;
  for (const row of checks.rows) use(row.url)!.checks[row.provider] = row;
  const evidence = yield* pageSources(ctx, site, use, scope, exact);
  if (yield* applyLive(ctx, site.site_url, exact, use)) scope.limited.push("Latest 1,000 live release pages");
  for (const page of map.values()) {
    page.issues = pageIssues(page, site.site_url, linked > (page.inventory?.links_known ?? 0));
    page.priority = page.issues[0]?.priority ?? 0;
  }
  return { map, scope, evidence };
});

const linkCoverage = operation(function* (ctx: ToolCtx, site: string) {
  const { results } = yield* database(() => ctx.env.DB.prepare("SELECT url FROM site_pages WHERE site_url=?1 AND links_known=1 LIMIT 2").bind(site).all());
  return results.length;
});

function inView(p: PageDetails, view: typeof PAGE_VIEWS[number]) {
  switch (view) {
    case "all": return true;
    case "tracked": return !!p.inventory;
    case "discovered": return !p.inventory;
    case "issues": return p.issues.length > 0;
    case "links": return p.issues.some(i => ["retired_link", "internal_links"].includes(i.kind));
    case "indexing": return p.issues.some(i => ["canonical", "indexing", "recrawl", "unexpected_index", "bing_error"].includes(i.kind));
    case "ai": return !!(p.metrics.google_ai_impressions || p.metrics.bing_ai_citations || p.metrics.cited_answers || p.metrics.crawler_requests);
    case "release": return p.issues.some(i => i.kind.startsWith("release_"));
    case "friction": return p.issues.some(i => i.kind.startsWith("friction_"));
    case "conversions": return !!p.metrics.key_events;
    case "changed": return !!p.latest_change;
  }
}

function summary(p: PageDetails): PageSummary {
  return {
    url: p.url, priority: p.priority, latest_change: p.latest_change, metrics: p.metrics,
    title: p.inventory?.title ?? "", topic: p.inventory?.topic ?? "", expectation: p.inventory?.expectation ?? "",
    issues: p.issues.map(i => i.kind), first_issue: p.issues[0]?.title ?? "",
  };
}

function sortValue(p: PageDetails, order: typeof PAGE_ORDERS[number]) {
  if (order === "url") return 0;
  if (order === "last_change") return p.latest_change ?? -1;
  return order === "priority" ? p.priority : p.metrics[order] ?? -1;
}

export const listPages = operation(function* (ctx: ToolCtx, args: Args): Steps<PageListing> {
  const site = yield* getSite(ctx, args);
  const offset = integer(args.offset ?? 0, 0, 1000000, "Offset");
  const limit = integer(args.limit ?? 20, 1, 100, "Limit");
  const query = textField(args.search, "Search", 300).toLowerCase();
  const view = choice(args.view ?? "all", PAGE_VIEWS);
  const order = choice(args.order ?? "priority", PAGE_ORDERS);
  const { map, scope } = yield* inventory(ctx, site);
  const all = [...map.values()];
  const matches = all.filter(p => inView(p, view) &&
    (!query || [p.url, p.inventory?.title, p.inventory?.topic].some(value => value?.toLowerCase().includes(query))));
  matches.sort((a, b) => sortValue(b, order) - sortValue(a, order) || a.url.localeCompare(b.url));
  const stats = { tracked: all.filter(p => p.inventory).length, issues: all.filter(p => p.issues.length).length,
    cited: all.filter(p => p.metrics.cited_answers).length, with_events: all.filter(p => p.metrics.key_events).length };
  return { ...scope, total: map.size, matched: matches.length, stats, pages: matches.slice(offset, offset + limit).map(summary),
    next: matches.length > offset + limit ? offset + limit : null };
});

export const getPage = operation(function* (ctx: ToolCtx, args: Args): Steps<PageView> {
  const site = yield* getSite(ctx, args);
  const url = sitePage(args.url, site.site_url);
  const [{ map, scope, evidence }, tasks] = yield* Effect.all([inventory(ctx, site, url), taskPreview(ctx, site, url)], { concurrency: 4 });
  const page = map.get(url)!;
  const [links, answer_targets] = yield* Effect.all([
    linkDetail(ctx, site.site_url, url, page.inventory), pageTargets(ctx,site.site_url,url,page.inventory),
  ], { concurrency: 4 });
  return { ...page, ...scope, ...evidence, tasks, links, answer_targets };
});
