import { httpSnapshot } from "../traffic/tools";
import { bingSnapshot } from "../bing-ai/report";
import { exportFor } from "../clarity/export";
import { fieldReport } from "./vitals";
import { PACKS } from "../packs";
import type { ToolCtx } from "../registry";
import { isRecord, OpError } from "../util";
import type { Finding } from "./search";
import { SOURCES, type Source, type ReportData, type Metrics, type DetailRow } from "./model";

type Read = <T>(name: string, args?: Record<string, unknown>) => Promise<T>;

interface GoogleReport {
  range: { current: { start_date: string; end_date: string } };
  current: Metrics | null;
  previous: Metrics | null;
  trend: DetailRow[];
  pages?: DetailRow[];
  coverage?: string;
}

interface SearchReport {
  findings: Finding[];
  coverage: string;
  pages: DetailRow[];
  queries: DetailRow[];
  sample: { query_pages: number; row_limit: number; capped: boolean };
}

async function google(read: Read, site: string, ai: boolean) {
  const options = { page_prefix: site, days: 28 };
  const [data, opportunities] = await Promise.all([
    read<GoogleReport>(ai ? "get_ai_performance" : "get_trend", options),
    ai ? null : read<SearchReport>("find_opportunities", { ...options, include_inventory: true, limit: 30 }),
  ]);
  const { start_date, end_date } = data.range.current;
  const sample = opportunities?.sample;
  const breadth = sample ? ` Reviewed ${sample.query_pages} query and page pairs${sample.capped ? " (row limit reached)" : ""}.` : "";
  return {
    period: start_date + " – " + end_date,
    metrics: data.current ?? { clicks: null, impressions: null, ctr: null },
    previous: data.previous ?? undefined,
    coverage: (opportunities?.coverage ?? data.coverage ?? "") + breadth,
    series: data.trend,
    tables: { Pages: opportunities?.pages ?? data.pages ?? [], ...(opportunities ? { Queries: opportunities.queries } : {}) },
    findings: opportunities?.findings,
  };
}

function sampleRows(value: unknown) {
  if (!Array.isArray(value)) throw new OpError("The provider did not return a list.");
  return value.filter(isRecord).slice(0, 50).map(row => {
    const entry: DetailRow = {};
    for (const [key, item] of Object.entries(row)) {
      if (typeof item === "number") entry[key] = item;
      if (typeof item === "string" && !key.startsWith("__")) entry[key] = item.slice(0, 500);
    }
    return entry;
  });
}

async function bing(read: Read): Promise<ReportData> {
  const [pages, issues, queries] = await Promise.all([
    read("get_page_stats"), read("get_crawl_issues"), read("get_query_stats"),
  ]);
  const tables = { "Crawl issues": sampleRows(issues), Queries: sampleRows(queries), Pages: sampleRows(pages) };
  const issueCount = Array.isArray(issues) ? issues.length : null;
  const findings = issueCount ? [{
    kind: "bing_issues", title: "Inspect Bing crawl issues", priority: 65,
    evidence: `Bing reported ${issueCount} crawl issue records.`,
    action: "Inspect the affected URLs and their expected status. Prioritize important currently published pages.",
  }] : [];
  return {
    period: "Latest provider data", coverage: "Up to 50 records per table. Bing controls each report's reporting window.",
    metrics: { issue_records: issueCount, page_records: Array.isArray(pages) ? pages.length : null },
    tables, findings,
  };
}

interface CrawlGroup {
  count: number;
  dimensions: Record<string, string | number>;
  sum?: { edgeResponseBytes?: number };
}

async function crawl(read: Read, hostname: string, referrals: boolean): Promise<ReportData> {
  const report = referrals ? "referrals" : "crawlers";
  const data = await read<{ rows: CrawlGroup[]; attribution: string; start: string; end: string }>("get_ai_crawl_report", { report, hostname });
  const flatten = (row: CrawlGroup) => ({ ...row.dimensions, requests: row.count, bytes: row.sum?.edgeResponseBytes ?? null });
  const rows = data.rows.map(flatten);
  const paths = referrals ? undefined : await read<{ rows: CrawlGroup[] }>("get_ai_crawl_report",
    { report: "crawler_paths", hostname }).catch(() => null);
  const sum = (groups: CrawlGroup[]) => groups.reduce((n, g) => n + g.count, 0);
  const failed = sum(data.rows.filter(row => Number(row.dimensions.edgeResponseStatus) >= 400));
  const requests = sum(data.rows);
  const metrics: Metrics = referrals ? { referral_requests: requests } : { requests, error_requests: failed };
  const findings = !referrals && failed ? [{
    kind: "crawl_responses", priority: Math.min(90, 50 + Math.round(40 * failed / requests)),
    title: "Check AI crawler responses", evidence: `${failed} of ${requests} observed requests returned HTTP 4xx or 5xx.`,
    action: "Check the response codes, requested paths and intended crawler policy. A deliberate block may be correct.",
  }] : [];
  return {
    period: "24 hours ending " + data.end.slice(0, 16).replace("T", " ") + " UTC",
    coverage: data.attribution + ". Up to 100 sampled groups per table. User agents and referrers are self-reported." +
      (paths === null ? " The path breakdown was unavailable." : ""),
    metrics, tables: { Requests: rows, ...(paths && { Paths: paths.rows.map(flatten) }) }, findings,
  };
}

async function speed(read: Read, url: string): Promise<ReportData> {
  const { result } = await read<{ result: DetailRow }>("run", { url, strategy: "mobile" });
  if (typeof result.score !== "number") throw new OpError("PageSpeed returned no performance score.");
  const score = Math.round(result.score * 100);
  return {
    period: "Mobile lab test", coverage: "One simulated mobile visit to the homepage. Compare repeated runs and corroborate with real-user data.",
    metrics: { mobile_score: score }, tables: { Lighthouse: [result] },
    findings: score < 75 ? [{
      kind: "mobile_speed", title: "Investigate mobile performance", url, priority: Math.max(40, 95 - Math.round(score / 2)),
      evidence: `The mobile lab score was ${score}/100.`, action: "Repeat the run and check field data in CrUX before choosing optimizations.",
    }] : [],
  };
}

export function providerReader(ctx: ToolCtx, source: Source, property: string): Read {
  const ns = SOURCES[source].provider;
  const pack = PACKS.find(p => p.namespace === ns);
  return async <T>(name: string, args = {}) => {
    const tool = pack?.tools.find(t => t.name === ns + "_" + name);
    if (!tool || tool.write) throw new OpError("No report is available for this source.");
    if (tool.requiresCredential && !await pack?.credentialsPresent(ctx.env)) throw new OpError("Connect a key enabled for this report first.");
    const input = ns === "ga4" ? { property_id: property } : { site_url: property };
    return await tool.handler({ ...ctx, scope: "read" }, { ...args, ...input }) as T;
  };
}

export async function collect(ctx: ToolCtx, site: string, source: Exclude<Source, "visibility" | "inventory" | "evidence" | "release" | "logs" | "sitemaps" | "links">, property: string): Promise<ReportData> {
  const read = providerReader(ctx, source, property);
  const hostname = new URL(site).hostname;
  switch (source) {
    case "search": return google(read, site, false);
    case "google_ai": return google(read, site, true);
    case "analytics": return read<ReportData>("get_acquisition", { hostname });
    case "bing_ai": return bingSnapshot(ctx, site, property);
    case "bing": return bing(read);
    case "http": return httpSnapshot(ctx, site, property);
    case "crawl": return crawl(read, hostname, false);
    case "referrals": return crawl(read, hostname, true);
    case "friction": return exportFor(ctx.env, site);
    case "speed": return speed(read, site);
    case "vitals": return fieldReport(read, site);
    case "indexnow": {
      await read("check_site");
      return { period: "Verification check", coverage: "The hosted key matches. No URLs were submitted.", metrics: { verified: 1 } };
    }
  }
}
