import { withGoogleReads } from "../google";
import * as Effect from "effect/Effect";
import { operation, type Program } from "../effects/program";
import { obj, SITE_URL, type ToolCtx, type ToolDef } from "../registry";
import { clampInt, isRecord, OpError, str, strList } from "../util";
import { dates } from "./period";
import { findOpportunities, searchMetrics, searchRows } from "./search";

type Args = Record<string, unknown>;
type Query = (ctx: ToolCtx, args: Args) => Program<{ rows: unknown[] }>;

export function searchScope(args: Args) {
  const scope = str(args.scope) || "overall";
  if (scope !== "overall" && scope !== "generativeAi") throw new OpError("Use overall or generativeAi for scope.");
  if (scope === "overall") return undefined;
  const type = str(args.search_type) || "web";
  if (!["web", "webMultimodal", "discover"].includes(type)) throw new OpError("Generative AI scope requires web, webMultimodal or discover.");
  const dimensions = strList(args.dimensions);
  if (Array.isArray(args.filters)) {
    for (const f of args.filters) if (isRecord(f)) dimensions.push(str(f.dimension));
  }
  if (dimensions.includes("query")) throw new OpError("Google does not provide query-level generative AI data. Choose page, country, device or date.");
  return scope;
}

function reportInput(args: Args) {
  const range = dates(clampInt(args.days, 7, 90, 28), args.end_date);
  const filters = [];
  if (args.page_prefix !== undefined) {
    const prefix = URL.parse(str(args.page_prefix));
    if (!prefix || !["https:", "http:"].includes(prefix.protocol) || prefix.username || prefix.password || prefix.hash)
      throw new OpError("Use an absolute page prefix, e.g. https://example.com/blog/.");
    const escaped = prefix.href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filters.push({ dimension: "page", operator: "includingRegex", expression: "^" + escaped });
  }
  for (const dimension of ["country", "device"]) {
    const value = str(args[dimension]);
    if (value) filters.push({ dimension, operator: "equals", expression: value });
  }
  return { range, base: { site_url: args.site_url, filters, data_state: "final" } };
}

function pageRows(rows: unknown[], layout: "page" | "query-page", args: Args) {
  const prefix = args.page_prefix !== undefined ? new URL(str(args.page_prefix)).href : "";
  return searchRows(rows, layout).filter(row => row.page.startsWith(prefix));
}

function withDate(rows: unknown[]) {
  return rows.flatMap(row => {
    const metrics = searchMetrics(row);
    if (!metrics || !isRecord(row) || !Array.isArray(row.keys)) return [];
    return [{ date: str(row.keys[0]), clicks: metrics.clicks, impressions: metrics.impressions }];
  });
}

function traffic(rows: unknown[]) {
  const m = searchMetrics(rows[0]);
  return m && { clicks: m.clicks, impressions: m.impressions, ctr: m.ctr };
}

const aiPerformance = operation(function* (query: Query, ctx: ToolCtx, args: Args) {
  const { base, range } = reportInput(args);
  const scope = "generativeAi";
  const read = operation(function* (dates: object, dimensions: string[]) {
    return (yield* query(ctx, {
      ...base, ...dates, scope, search_type: args.search_type, dimensions, row_limit: 100,
    })).rows;
  });
  const [current, previous, pages, trend] = yield* Effect.all([
    read(range.current, []), read(range.previous, []), read(range.current, ["page"]), read(range.current, ["date"]),
  ], { concurrency: 4 });
  return { range, scope, current: traffic(current), previous: traffic(previous),
    trend: withDate(trend), pages: pageRows(pages, "page", args).slice(0, 100).map(({ page, clicks, impressions, ctr }) => ({ page, clicks, impressions, ctr })),
    coverage: "Google generative AI features only. No query, position or recommendation data. Empty results are unknown. Coverage begins 2026-05-18." };
});

const searchPerformance = operation(function* (query: Query, ctx: ToolCtx, args: Args) {
  const { base, range } = reportInput(args);
  const read = operation(function* (dates: object, dimensions: string[]) {
    return (yield* query(ctx, {
      ...base, ...dates, dimensions, row_limit: 100,
    })).rows;
  });
  const [current, previous, trend] = yield* Effect.all([
    read(range.current, []), read(range.previous, []), read(range.current, ["date"]),
  ], { concurrency: 4 });
  return { range, current: searchMetrics(current[0]), previous: searchMetrics(previous[0]), trend: withDate(trend) };
});

const opportunities = operation(function* (query: Query, ctx: ToolCtx, args: Args) {
  const { base, range } = reportInput(args);
  const rowLimit = clampInt(args.row_limit, 100, 25000, 2500);
  const min = clampInt(args.min_impressions, 1, 1000000, 25);
  const limit = clampInt(args.limit, 1, 100, 15);
  const read = operation(function* (dates: object, dimensions: string[], row_limit: number = rowLimit) {
    return (yield* query(ctx, { ...base, ...dates, dimensions, row_limit })).rows;
  });
  const [pairs, current, previous] = yield* Effect.all([
    read(range.current, ["query", "page"]), read(range.current, ["page"]), read(range.previous, ["page"]),
  ], { concurrency: 4 });
  const queries = pageRows(pairs, "query-page", args);
  const pages = pageRows(current, "page", args);
  const before = pageRows(previous, "page", args);
  const reach = { query_pages: queries.length, pages: pages.length, previous_pages: before.length, row_limit: rowLimit,
    capped: [pairs, current, previous].some(set => set.length === rowLimit), min_impressions: min };
  const result = findOpportunities(queries, pages, before, min, limit);
  const inventory = args.include_inventory === true ? { pages: pages.slice(0, 100), queries: queries.slice(0, 100) } : {};
  return { range, sample: reach, ...result, ...inventory,
    coverage: "Top rows by clicks, some queries omitted by Google. Missing pages are not counted as zero. Priorities rank evidence by scale, not predicted revenue." };
});

const basicFields = {
  site_url: SITE_URL, days: { type: "integer", minimum: 7, maximum: 90 },
  end_date: { type: "string", description: "YYYY-MM-DD, defaults to three days ago in Pacific time" },
  page_prefix: { type: "string" }, country: { type: "string" }, device: { type: "string" },
};

export function googleReports(query: Query): ToolDef[] {
  return [
    {
      name: "gsc_get_trend", namespace: "gsc", write: false,
      description: "Get finalized web search totals and daily trend vs the previous period, optionally limited to a URL prefix, country and device.",
      inputSchema: obj(basicFields, ["site_url"]),
      handler: (ctx, args) => withGoogleReads(ctx.env, searchPerformance(query, ctx, args)),
    },
    {
      name: "gsc_find_opportunities", namespace: "gsc", write: false,
      description: "Find near-page-one queries, low CTR vs position peers, overlapping pages and content decay with evidence and next steps. Increase row_limit for deeper analysis.",
      inputSchema: obj({ ...basicFields, row_limit: { type: "integer", minimum: 100, maximum: 25000 },
        min_impressions: { type: "integer" }, limit: { type: "integer" }, include_inventory: { type: "boolean" } }, ["site_url"]),
      handler: (ctx, args) => withGoogleReads(ctx.env, opportunities(query, ctx, args)),
    },
    {
      name: "gsc_get_ai_performance", namespace: "gsc", write: false,
      description: "Compare Google generative AI clicks, impressions and CTR with the previous period. Returns daily trend and cited landing pages. Query and position are unavailable.",
      inputSchema: obj({ ...basicFields, search_type: { type: "string", enum: ["web", "webMultimodal", "discover"] } }, ["site_url"]),
      handler: (ctx, args) => withGoogleReads(ctx.env, aiPerformance(query, ctx, args)),
    },
  ];
}
