import * as Effect from "effect/Effect";
import { operation, fail } from "../effects/program";
import { googleReports, searchScope } from "../signals/google";
import { findOpportunities, searchRows } from "../signals/search";
import { cacheGet, cachePut } from "../creds";
import { GoogleApiError, googleAccessToken, googleConfigured, googleFetch, googleReport, withGoogleReads, withGoogleSession } from "../google";
import { obj, SITE_URL, type ConnectorPack, type ToolCtx } from "../registry";
import { clampInt, isRecord, OpError, str, strList } from "../util";

const API = "https://www.googleapis.com/webmasters/v3";
const PAGE = 25000;
export const MAX_ROWS = 50000;

export function planPages(rowLimit: number): number[] {
  const starts: number[] = [];
  for (let start = 0; start < rowLimit; start += PAGE) starts.push(start);
  return starts;
}

export function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

function nonnegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function validRow(row: unknown, dimensions: string[]) {
  if (!isRecord(row) || !nonnegative(row.clicks) || !nonnegative(row.impressions)) return false;
  if (row.ctr !== undefined && (!nonnegative(row.ctr) || row.ctr > 1)) return false;
  if (row.position !== undefined && !nonnegative(row.position)) return false;
  if (!dimensions.length && row.keys === undefined) return true;
  if (!Array.isArray(row.keys) || (dimensions.length && row.keys.length !== dimensions.length)) return false;
  return row.keys.every((key, i) => typeof key === "string" &&
    (!["date", "page", "query"].includes(dimensions[i] ?? "") || Boolean(key.trim())));
}

function validRows(rows: unknown, dimensions: string[], limit: number): rows is unknown[] {
  return Array.isArray(rows) && rows.length <= limit && rows.every(row => validRow(row, dimensions));
}

function cachedRows(body: string | null, site: string, dimensions: string[], limit: number) {
  if (!body) return null;
  let data: unknown;
  try { data = JSON.parse(body); } catch { return null; }
  if (!isRecord(data) || data.site_url !== site || !validRows(data.rows, dimensions, limit)) return null;
  return data.row_count === data.rows.length ? data.rows : null;
}

function searchPage(data: Record<string, unknown>, dimensions: string[], limit: number): unknown[] {
  // Google can omit the repeated field for an empty, aggregated result.
  if (data.rows === undefined && ["byPage", "byProperty", "byNewsShowcasePanel", "auto"].includes(str(data.responseAggregationType))) return [];
  if (!validRows(data.rows, dimensions, limit))
    throw new OpError("Search Console returned an invalid report. Try again later.");
  return data.rows;
}

const queryAnalytics = operation(function* (ctx: ToolCtx, args: Record<string, unknown>) {
  const site = str(args.site_url);
  if (!site) return yield* fail("site_url is required.");
  const scope = searchScope(args);
  const rowLimit = clampInt(args.row_limit, 1, MAX_ROWS, 1000);
  const token = yield* googleAccessToken(ctx.env);
  const startDate = str(args.start_date) || isoDaysAgo(30);
  const endDate = str(args.end_date) || isoDaysAgo(2);
  const cacheKey = JSON.stringify(["gsc-v2", token, startDate, endDate, args]);
  const dimensions = strList(args.dimensions);
  const cached = cachedRows(yield* cacheGet(ctx.env, cacheKey), site, dimensions, rowLimit);
  if (cached) return { site_url: site, rows: cached, row_count: cached.length, cached: true };
  const rows: unknown[] = [];
  for (const startRow of planPages(rowLimit)) {
    const limit = Math.min(PAGE, rowLimit - startRow);
    const body: Record<string, unknown> = {
      startDate,
      endDate,
      dimensions,
      scope,
      type: str(args.search_type) || "web",
      rowLimit: limit,
      startRow,
      dataState: str(args.data_state) || "final",
    };
    if (Array.isArray(args.filters) && args.filters.length) {
      body.dimensionFilterGroups = [{ filters: args.filters }];
    }
    const data = yield* googleReport(
      ctx.env,
      `${API}/sites/${encodeURIComponent(site)}/searchAnalytics/query`,
      body,
      token,
    );
    const page = searchPage(data, dimensions, limit);
    rows.push(...page);
    if (page.length < limit) break;
  }
  const result = { site_url: site, rows, row_count: rows.length };
  if (rows.length <= 2500) {
    const body = JSON.stringify(result);
    if (body.length < 480000) yield* cachePut(ctx.env, cacheKey, body, 300);
  }
  return result;
});

function totals(rows: unknown[]): { clicks: number; impressions: number; ctr: number; position: number } {
  let clicks = 0;
  let impressions = 0;
  let positionWeight = 0;
  for (const r of rows) {
    if (!isRecord(r)) continue;
    clicks += Number(r.clicks ?? 0);
    impressions += Number(r.impressions ?? 0);
    positionWeight += Number(r.position ?? 0) * Number(r.impressions ?? 0);
  }
  return {
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : 0,
    position: impressions ? positionWeight / impressions : 0,
  };
}

const performanceReview = operation(function* (ctx: ToolCtx, args: Record<string, unknown>) {
  const site = str(args.site_url);
  if (!site) return yield* fail("site_url is required.");
  const days = clampInt(args.days, 7, 90, 28);
  const base = { site_url: site, row_limit: 25, dimensions: [] };
  const range = { start_date: isoDaysAgo(days + 1), end_date: isoDaysAgo(2) };
  const [current, previous, topQueries, topPages, sitemaps] = yield* Effect.all([
    queryAnalytics(ctx, { ...base, ...range }),
    queryAnalytics(ctx, { ...base, start_date: isoDaysAgo(days * 2 + 1), end_date: isoDaysAgo(days + 2) }),
    queryAnalytics(ctx, { ...base, ...range, dimensions: ["query"], row_limit: 2500 }),
    queryAnalytics(ctx, { ...base, ...range, dimensions: ["page"], row_limit: 10 }),
    googleFetch(ctx.env, `${API}/sites/${encodeURIComponent(site)}/sitemaps`),
  ], { concurrency: 3 });
  const cur = totals(current.rows);
  const prev = totals(previous.rows);
  const delta = (a: number, b: number) => (b ? (a - b) / b : 0);
  return {
    site_url: site,
    days,
    current: cur,
    previous: prev,
    change: {
      clicks: delta(cur.clicks, prev.clicks),
      impressions: delta(cur.impressions, prev.impressions),
      ctr: delta(cur.ctr, prev.ctr),
      position: cur.position - prev.position,
    },
    top_queries: topQueries.rows.slice(0, 10),
    query_candidates: findOpportunities(searchRows(topQueries.rows, "query"), [], [], 25, 10).findings,
    queries_reviewed: topQueries.rows.length,
    top_pages: topPages.rows,
    sitemaps: sitemaps.sitemap ?? [],
  };
});

function inspectUrl(ctx: ToolCtx, site: string, url: string) {
  return googleFetch(ctx.env, "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", {
    method: "POST",
    body: JSON.stringify({ inspectionUrl: url, siteUrl: site }),
  });
}

function inspectBatch(ctx: ToolCtx, args: Record<string, unknown>) {
  const urls = strList(args.urls).slice(0, 10);
  const inspections = Effect.forEach(urls, url => Effect.match(inspectUrl(ctx, str(args.site_url), url), {
    onFailure: error => ({ url, error: error.message }),
    onSuccess: data => {
      const result = isRecord(data.inspectionResult) ? data.inspectionResult : {};
      const index = isRecord(result.indexStatusResult) ? result.indexStatusResult : {};
      return { url, verdict: index.verdict ?? "UNKNOWN", coverage: index.coverageState ?? null, canonical: index.googleCanonical ?? null };
    },
  }));
  return withGoogleSession(ctx.env, Effect.map(inspections, results => ({ results })));
}

const VERIFICATION = "https://www.googleapis.com/siteVerification/v1";
function verificationSite(value: unknown) {
  const site = str(value);
  const domain = /^sc-domain:((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63})$/i.exec(site)?.[1];
  if (domain) return { type: "INET_DOMAIN", identifier: domain.toLowerCase() };
  const url = URL.parse(site);
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash || url.search) {
    throw new OpError("Use a Search Console domain or URL-prefix property.");
  }
  return { type: "SITE", identifier: url.href };
}

const addSite = operation(function* ({ env }: ToolCtx, args: Record<string, unknown>) {
  const page = verificationSite(args.site_url);
  const site_url = page.type === "INET_DOMAIN" ? "sc-domain:" + page.identifier : page.identifier;
  const endpoint = API + "/sites/" + encodeURIComponent(site_url);
  yield* googleFetch(env, endpoint, { method: "PUT" });
  const status = yield* Effect.orElseSucceed(googleFetch(env, endpoint), () => null);
  const permission_level = str(status?.permissionLevel) || null;
  const state = permission_level === "siteOwner" ? "verified" : permission_level === "siteUnverifiedUser" ? "unverified" : "unknown";
  return { site_url, added: true, permission_level, state };
});

function ownershipTool(action: "proof" | "verify"): ConnectorPack["tools"][number] {
  return {
    name: `gsc_${action === "proof" ? "get_verification_proof" : "verify_site"}`,
    namespace: "gsc",
    description: action === "proof" ? "Get the DNS TXT record or public file needed to prove Search Console ownership." : "Ask Google to check the published ownership proof and add the property to Search Console.",
    inputSchema: obj({ site_url: SITE_URL }, ["site_url"]),
    write: true,
    handler: operation(function* ({ env }, args) {
      const site = verificationSite(args.site_url);
      const domain = site.type === "INET_DOMAIN";
      const verificationMethod = domain ? "DNS_TXT" : "FILE";
      if (action === "proof") {
        const result = yield* googleFetch(env, VERIFICATION + "/token", {
          method: "POST", body: JSON.stringify({ site, verificationMethod }),
        });
        const token = str(result.token);
        if (!token || (!domain && !/^google[a-z0-9]+\.html$/i.test(token))) {
          return yield* fail("Google did not return a usable verification proof.");
        }
        return domain ? { type: "TXT", name: site.identifier, value: token }
          : { url: new URL(token, site.identifier).href, file_name: token, contents: `google-site-verification: ${token}` };
      }
      const property = domain ? "sc-domain:" + site.identifier : site.identifier;
      const check = operation(function* () {
        const result = yield* googleFetch(env, VERIFICATION + "/webResource?verificationMethod=" + verificationMethod, {
          method: "POST", body: JSON.stringify({ site }),
        });
        if (!str(result.id)) return yield* fail("Google did not confirm ownership.");
        yield* googleFetch(env, `${API}/sites/${encodeURIComponent(property)}`, { method: "PUT" });
        return { site_url: property, verified: true, state: "verified" };
      });
      return yield* Effect.catch(check(), error => {
        if (!(error instanceof GoogleApiError)) return Effect.fail(error);
        const state = error.code === "proof_missing" ? domain ? "pending_dns" : "pending_file" : "failed";
        return Effect.succeed({ site_url: property, verified: false, state, code: error.code, error: error.message });
      });
    }),
  };
}

function sitemapWrite(action: "submit" | "delete"): ConnectorPack["tools"][number] {
  const remove = action === "delete";
  return {
    name: "gsc_" + action + "_sitemap", namespace: "gsc", write: true, destructive: remove,
    description: remove ? "Remove a sitemap from Search Console. Check the exact property and URL with list_sitemaps first." :
      "Submit a sitemap URL to Google for a property.",
    inputSchema: obj({ site_url: SITE_URL, sitemap_url: { type: "string" } }, ["site_url", "sitemap_url"]),
    handler: operation(function* (ctx, args) {
      const site_url = str(args.site_url);
      const sitemap = str(args.sitemap_url);
      verificationSite(site_url);
      const url = URL.parse(sitemap);
      if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password || url.hash)
        return yield* fail("Provide the exact public HTTP or HTTPS sitemap URL without a fragment.");
      yield* googleFetch(ctx.env, `${API}/sites/${encodeURIComponent(site_url)}/sitemaps/${encodeURIComponent(sitemap)}`,
        { method: remove ? "DELETE" : "PUT" });
      return remove ? { site_url, removed: sitemap } : { site_url, submitted: sitemap };
    }),
  };
}

export const gscPack: ConnectorPack = {
  id: "google-search-console",
  name: "Google Search Console",
  namespace: "gsc",
  authType: "oauth",
  blurb: "Search performance, sitemaps and URL inspection for your Google properties.",
  provider: "Google",
  connectionId: "google",
  setupKind: "oauth-or-service-account",
  authLabel: "OAuth or service account",
  access: "Read + write actions",
  examples: [
    "See clicks, impressions and average position for a page or query",
    "Inspect whether a URL is indexed and which canonical Google chose",
    "List and submit sitemaps for a property",
  ],
  recommendation: "Start here — this is the core one",
  setupFields: [],
  credentialsPresent: googleConfigured,
  health: operation(function* (env) {
    const data = yield* googleFetch(env, `${API}/sites`);
    const entries = Array.isArray(data.siteEntry) ? data.siteEntry : [];
    const items = entries
      .map((e) => (isRecord(e) ? str(e.siteUrl) : ""))
      .filter(Boolean)
      .slice(0, 100);
    return { ok: true, detail: `${entries.length} properties visible`, count: entries.length, items };
  }),
  tools: [
    ...googleReports(queryAnalytics),
    ownershipTool("proof"),
    ownershipTool("verify"),
    {
      name: "gsc_add_site", namespace: "gsc", description: "Add a property to Search Console. Use the verification tools to prove ownership.",
      inputSchema: obj({ site_url: SITE_URL }, ["site_url"]), write: true,
      handler: addSite,
    },
    {
      name: "gsc_list_sites",
      namespace: "gsc",
      description: "List every Search Console property the Google connection can access, with permission levels.",
      inputSchema: obj(),
      write: false,
      handler: (ctx) => googleFetch(ctx.env, `${API}/sites`),
    },
    {
      name: "gsc_get_site",
      namespace: "gsc",
      description: "Get one Search Console property and your permission level on it.",
      inputSchema: obj({ site_url: SITE_URL }, ["site_url"]),
      write: false,
      handler: (ctx, args) => googleFetch(ctx.env, `${API}/sites/${encodeURIComponent(str(args.site_url))}`),
    },
    {
      name: "gsc_query_search_analytics",
      namespace: "gsc",
      description:
        "Query clicks, impressions, CTR and position. Dimensions: query, page, country, device, date, searchAppearance. Bounded server-side pagination up to 50,000 rows.",
      inputSchema: obj(
        {
          site_url: SITE_URL,
          start_date: { type: "string", description: "YYYY-MM-DD (default 30 days ago)" },
          end_date: { type: "string", description: "YYYY-MM-DD (default 2 days ago)" },
          dimensions: { type: "array", items: { type: "string" } },
          search_type: { type: "string", enum: ["web", "image", "video", "news", "discover", "googleNews", "webMultimodal"] },
          scope: { type: "string", enum: ["overall", "generativeAi"], description: "Google AI features omit queries and position." },
          row_limit: { type: "number", description: "1-50000, default 1000" },
          filters: { type: "array", items: { type: "object" }, description: "dimensionFilterGroups filters" },
          data_state: { type: "string", enum: ["final", "all"] },
        },
        ["site_url"],
      ),
      write: false,
      handler: queryAnalytics,
    },
    {
      name: "gsc_list_sitemaps",
      namespace: "gsc",
      description: "List submitted sitemaps for a property.",
      inputSchema: obj({ site_url: SITE_URL }, ["site_url"]),
      write: false,
      handler: (ctx, args) => googleFetch(ctx.env, `${API}/sites/${encodeURIComponent(str(args.site_url))}/sitemaps`),
    },
    {
      name: "gsc_get_sitemap",
      namespace: "gsc",
      description: "Get one submitted sitemap's status and errors.",
      inputSchema: obj(
        { site_url: SITE_URL, sitemap_url: { type: "string" } },
        ["site_url", "sitemap_url"],
      ),
      write: false,
      handler: (ctx, args) => googleFetch(
          ctx.env,
          `${API}/sites/${encodeURIComponent(str(args.site_url))}/sitemaps/${encodeURIComponent(str(args.sitemap_url))}`,
        ),
    },
    sitemapWrite("submit"),
    sitemapWrite("delete"),
    {
      name: "gsc_inspect_url",
      namespace: "gsc",
      description: "Inspect the indexed version of one URL: index status, coverage, canonical, mobile usability.",
      inputSchema: obj(
        { site_url: SITE_URL, url: { type: "string" } },
        ["site_url", "url"],
      ),
      write: false,
      handler: (ctx, args) => inspectUrl(ctx, str(args.site_url), str(args.url)),
    },
    {
      name: "gsc_batch_inspect",
      namespace: "gsc",
      description: "Inspect up to 10 URLs in one call and return a compact per-URL verdict summary.",
      inputSchema: obj(
        { site_url: SITE_URL, urls: { type: "array", items: { type: "string" } } },
        ["site_url", "urls"],
      ),
      write: false,
      handler: inspectBatch,
    },
    {
      name: "gsc_performance_review",
      namespace: "gsc",
      description:
        "Composite review: current vs previous period totals with deltas, top queries, top pages and sitemap status for one property.",
      inputSchema: obj(
        { site_url: SITE_URL, days: { type: "number", description: "7-90, default 28" } },
        ["site_url"],
      ),
      write: false,
      handler: (ctx, args) => withGoogleReads(ctx.env, performanceReview(ctx, args)),
    },
  ],
};
