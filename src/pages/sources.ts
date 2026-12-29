import * as Effect from "effect/Effect";
import { operation, database } from "../effects/program";
import { frictionIssue } from "../clarity/normalize";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import type { DetailRow, Source } from "../signals/model";
import { permitted } from "../signals/store";
import { str } from "../util";
import { internalLink } from "./normalize";
import type { PageDetails, PageScope, PageView } from "./model";

type Tables = Record<string, DetailRow[]>;
type UsePage = (url: string) => PageDetails | undefined;
interface Snapshot { source: Source; captured_at: number; period: string; data: string }
interface Mention { citations: string; id: string }
interface Change { urls: string; title: string; id: string; occurred_at: number }

function num(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function traffic(tables: Tables, use: UsePage, ai: boolean) {
  for (const row of tables.Pages ?? []) {
    const page = use(str(row.page));
    if (!page) continue;
    const m = page.metrics;
    if (ai) {
      m.google_ai_clicks = num(row.clicks);
      m.google_ai_impressions = num(row.impressions);
    } else {
      m.clicks = num(row.clicks);
      m.impressions = num(row.impressions);
      m.position = num(row.position);
      m.ctr = num(row.ctr);
    }
  }
}

function bing(tables: Tables, use: UsePage) {
  for (const row of tables.Pages ?? []) {
    const page = use(str(row.Url ?? row.Query));
    if (!page) continue;
    page.metrics.bing_clicks = num(row.Clicks);
    page.metrics.bing_impressions = num(row.Impressions);
  }
  for (const row of tables["Crawl issues"] ?? []) {
    const page = use(str(row.Url));
    if (page) page.metrics.bing_http = num(row.HttpCode ?? row.HttpStatus);
  }
}

function landings(tables: Tables, use: UsePage) {
  for (const row of tables["Landing pages"] ?? []) {
    const path = str(row.landingPage);
    const page = path.startsWith("/") && use(path);
    if (!page) continue;
    page.metrics.sessions = num(row.sessions);
    page.metrics.key_events = num(row.key_events);
  }
}

function clarity(tables: Tables, use: UsePage) {
  for (const row of tables.Pages ?? []) {
    const page = use(str(row.page));
    if (!page) continue;
    page.metrics.clarity_sessions = num(row.sessions);
    page.metrics.dead_click_rate = num(row.dead_click_rate);
    page.metrics.rage_click_rate = num(row.rage_click_rate);
    page.metrics.error_click_rate = num(row.error_click_rate);
    page.metrics.script_error_rate = num(row.script_error_rate);
    page.metrics.quick_back_rate = num(row.quick_back_rate);
    page.metrics.excessive_scroll_rate = num(row.excessive_scroll_rate);
    page.metrics.scroll_depth_rate = num(row.scroll_depth_rate);
    const issue = frictionIssue(row);
    if (issue) page.issues.push(issue);
  }
}

function reportedRequests(tables: Tables, use: UsePage) {
  for (const row of tables.Pages ?? []) {
    const page=use(str(row.page));
    if (!page) continue;
    page.metrics.log_requests=num(row.requests);
    page.metrics.log_server_errors=num(row.server_errors);
    page.metrics.log_missing=num(row.missing);
    page.metrics.log_ai_requests=num(row.ai_requests);
    page.metrics.log_ai_errors=num(row.ai_errors);
    page.metrics.log_ai_referrals=num(row.ai_referrals);
  }
}

function edgeRequests(tables: Tables, use: UsePage) {
  for (const row of tables.Pages ?? []) {
    const page = use(str(row.page));
    if (!page) continue;
    page.metrics.http_requests = num(row.requests);
    page.metrics.http_server_errors = num(row.server_errors);
    page.metrics.http_missing = num(row.missing);
    page.metrics.http_throttled = num(row.throttled);
    page.metrics.http_redirects = num(row.redirects);
  }
}

function bots(tables: Tables, use: UsePage, host: string) {
  for (const row of tables.Paths ?? []) {
    if (str(row.clientRequestHTTPHost).toLowerCase() !== host) continue;
    const page = use(str(row.clientRequestPath));
    if (!page || num(row.requests) === undefined) continue;
    const m = page.metrics;
    m.crawler_requests = (m.crawler_requests ?? 0) + Number(row.requests);
    if (Number(row.edgeResponseStatus) >= 400) m.crawler_errors = (m.crawler_errors ?? 0) + Number(row.requests);
  }
}

function bingAI(tables: Tables, use: UsePage, page: string, pairs: PageView["bing_grounding"]) {
  for (const row of tables.Pages ?? []) {
    const item = use(str(row.page));
    if (item) item.metrics.bing_ai_citations = num(row.citations);
  }
  if (!page) return;
  for (const row of tables["Query and page pairs"] ?? []) {
    if (row.page === page && pairs.length < 20) pairs.push({ query: str(row.query), citations: Number(row.citations) });
  }
}

function applyReport(row: Snapshot, use: UsePage, host: string, exact: string, queries: PageView["queries"], pairs: PageView["bing_grounding"]) {
  const tables: Tables = JSON.parse(row.data ?? "{}");
  switch (row.source) {
    case "google_ai": return traffic(tables, use, true);
    case "search":
      traffic(tables, use, false);
      if (!exact) return;
      for (const item of tables.Queries ?? []) {
        if (item.page === exact) queries.push({ query: str(item.query), clicks: Number(item.clicks), impressions: Number(item.impressions) });
      }
      break;
    case "friction": return clarity(tables, use);
    case "analytics": return landings(tables, use);
    case "bing_ai": return bingAI(tables, use, exact, pairs);
    case "bing": return bing(tables, use);
    case "logs": return reportedRequests(tables,use);
    case "http": return edgeRequests(tables, use);
    case "crawl": return bots(tables, use, host);
  }
}

const savedSources = operation(function* (ctx: ToolCtx, site: Site) {
  const allowed = permitted(ctx, site);
  const sources = ["search", "google_ai", "analytics", "bing", "bing_ai", "http", "logs", "crawl", "friction"];
  const targets = Object.fromEntries(Object.entries(allowed).filter(([key]) => sources.includes(key)));
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT source,captured_at,summary->>'period' AS period,detail->'tables' AS data FROM site_reports WHERE id IN (
      SELECT (SELECT id FROM site_reports WHERE site_url=?1 AND source=a.key AND property=a.value ORDER BY day DESC LIMIT 1)
      FROM json_each(?2) a)`,
  ).bind(site.site_url, JSON.stringify(targets)).all<Snapshot>());
  return results;
});

const localHistory = operation(function* (ctx: ToolCtx, root: string, exact: string) {
  const [answers, edits] = yield* Effect.all([
    database(() => ctx.env.DB.prepare(
      "SELECT id,citations FROM visibility_answers WHERE site_url=?1 ORDER BY observed_at DESC,id LIMIT 501",
    ).bind(root).all<Mention>()),
    database(() => ctx.env.DB.prepare(
      `SELECT id,urls,title,occurred_at FROM site_changes WHERE site_url=?1
       AND (?2='' OR EXISTS(SELECT 1 FROM json_each(urls) WHERE value=?2))
       ORDER BY occurred_at DESC,id LIMIT 101`,
    ).bind(root, exact).all<Change>()),
  ], { concurrency: 4 });
  return { mentions: answers.results, changes: edits.results };
});

function applyHistory(rows: Effect.Success<ReturnType<typeof localHistory>>, use: UsePage, exact: string, limited: string[]) {
  const examples: string[] = [];
  const changes: PageView["changes"] = [];
  if (rows.mentions.length > 500) limited.push("Latest 500 answers");
  if (rows.changes.length > 100) limited.push("Latest 100 changes");
  for (const row of rows.mentions.slice(0, 500)) {
    const urls: string[] = JSON.parse(row.citations);
    for (const url of urls) {
      const page = use(url);
      if (!page) continue;
      page.metrics.cited_answers = (page.metrics.cited_answers ?? 0) + 1;
      if (url === exact && examples.length < 12) examples.push(row.id);
    }
  }
  for (const row of rows.changes.slice(0, 100)) {
    const urls: string[] = JSON.parse(row.urls);
    for (const url of urls) {
      const page = use(url);
      if (page && !page.latest_change) page.latest_change = row.occurred_at;
    }
    if (exact) changes.push({ id: row.id, title: row.title, occurred_at: row.occurred_at });
  }
  return { examples, changes };
}

export const pageSources = operation(function* (ctx: ToolCtx, site: Site, use: UsePage, scope: PageScope, exact: string) {
  const [reports, history] = yield* Effect.all([savedSources(ctx, site), localHistory(ctx, site.site_url, exact)], { concurrency: 4 });
  const queries: PageView["queries"] = [];
  const bing_grounding: PageView["bing_grounding"] = [];
  const own = (raw: string) => {
    if (!raw || (!raw.startsWith("/") && !raw.startsWith(site.site_url))) return;
    try { return use(internalLink(raw, site.site_url)); } catch { return; }
  };
  for (const row of reports) {
    scope.reports.push({ source: row.source, captured_at: row.captured_at, period: row.period });
    applyReport(row, own, new URL(site.site_url).hostname, exact, queries, bing_grounding);
  }
  return { queries, bing_grounding, ...applyHistory(history, own, exact, scope.limited) };
});
