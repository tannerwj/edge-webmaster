import { visibilitySnapshot } from "../visibility/reports";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, integer, listField, textField } from "../sites/validate";
import { nowSec, OpError, sha256Hex } from "../util";
import { collect } from "./collect";
import { SOURCES, REVIEW_STATES, type Source, type ReportData, type Summary, type Brief, type Opportunity, type RefreshResult } from "./model";
import type { Finding } from "./search";

interface Head {
  id: string;
  source: Source;
  property: string;
  captured_at: number;
  day: string;
  summary: string;
}

interface Report extends Head { detail: string }
type Access = Partial<Record<Source, string>>;
const keys = Object.keys(SOURCES) as Source[];

function permitted(ctx: ToolCtx, site: Site): Access {
  const out: Access = {};
  for (const source of keys) {
    const ns = SOURCES[source].provider;
    if (ns === "sites") out[source] = site.site_url;
    else if (ns === "pagespeed") {
      if (!ctx.grants || ctx.grants.pagespeed) out[source] = site.site_url;
    } else if (site.properties[ns]) out[source] = site.properties[ns];
  }
  return out;
}

function exactProperty(allowed: Access, source: Source): string {
  const property = allowed[source];
  if (!property) throw new OpError("Link the property in Profile and grant the agent access to this source.");
  return property;
}

function summaryOf(row: Head): Summary {
  return { id: row.id, source: row.source, day: row.day, captured_at: row.captured_at, ...JSON.parse(row.summary) };
}

async function saveReport(ctx: ToolCtx, site: Site, source: Source, property: string, data: ReportData) {
  const { tables, series, findings, ...summary } = data;
  const day = new Date().toISOString().slice(0, 10);
  const detail = JSON.stringify({ tables, series, findings });
  if (new TextEncoder().encode(detail).length > 1500000) throw new OpError("This report is too large to archive. Run a narrower query in Site reports.");
  const record = await ctx.env.DB.prepare(
    `INSERT INTO site_reports (site_url,source,property,id,captured_at,day,summary,detail)
     SELECT ?1,?2,?3,?4,?5,?6,?7,?8 WHERE EXISTS (SELECT 1 FROM sites WHERE site_url=?1 AND revision=?9)
     ON CONFLICT(site_url,source,property,day) DO UPDATE SET captured_at=excluded.captured_at, summary=excluded.summary, detail=excluded.detail
     RETURNING source, id, captured_at, day, summary`,
  ).bind(site.site_url, source, property, crypto.randomUUID(), nowSec(), day, JSON.stringify(summary), detail, site.revision).first<Head>();
  if (!record) throw new OpError("The site changed during collection. Refresh the profile and retry.");
  return summaryOf(record);
}

export async function refreshReports(ctx: ToolCtx, args: Args) {
  const site = await getSite(ctx, args);
  const access = permitted(ctx, site);
  const sources = listField(args.sources, "sources", keys.length, 20).map(value => choice(value, keys));
  if (!sources.length) throw new OpError("Select at least one source to refresh.");
  const targets = sources.map(source => ({ source, property: exactProperty(access, source) }));
  const results: RefreshResult[] = [];
  for (const { source, property } of targets) {
    try {
      const report = source === "visibility" ? await visibilitySnapshot(ctx, site) : await collect(ctx, site.site_url, source, property);
      results.push({ source, report: await saveReport(ctx, site, source, property, report) });
    } catch (error) {
      const message = error instanceof OpError ? error.message : "Could not collect this source. Check the connection and try again.";
      results.push({ source, error: message.slice(0, 350) });
    }
  }
  return { site_url: site.site_url, results };
}

const header = "id, source, property, captured_at, day, summary";

export async function reportHistory(ctx: ToolCtx, args: Args) {
  const site = await getSite(ctx, args);
  const source = choice(args.source, keys);
  const property = exactProperty(permitted(ctx, site), source);
  const before = textField(args.before, "Before date", 10) || "9999-12-31";
  const limit = integer(args.limit ?? 30, 1, 100, "Limit");
  const { results } = await ctx.env.DB.prepare(
    `SELECT ${header} FROM site_reports WHERE site_url=?1 AND source=?2 AND property=?3 AND day<?4 ORDER BY day DESC LIMIT ?5`,
  ).bind(site.site_url, source, property, before, limit).all<Head>();
  return { history: results.map(summaryOf) };
}

export async function getReport(ctx: ToolCtx, args: Args) {
  const site = await getSite(ctx, args);
  const source = choice(args.source, keys);
  const property = exactProperty(permitted(ctx, site), source);
  const id = textField(args.id, "Report ID", 50);
  const row = await ctx.env.DB.prepare(
    `SELECT ${header}, detail FROM site_reports WHERE site_url=?1 AND source=?2 AND property=?3 AND (?4='' OR id=?4) ORDER BY day DESC LIMIT 1`,
  ).bind(site.site_url, source, property, id).first<Report>();
  if (!row) throw new OpError("No saved report for this source. Run a refresh to collect one.");
  const detail: ReportData = JSON.parse(row.detail);
  const table = textField(args.table, "Table", 100);
  const offset = integer(args.offset ?? 0, 0, 10000, "Offset");
  const limit = integer(args.limit ?? 25, 1, 100, "Limit");
  const tables = detail.tables ?? {};
  if (table && !Object.hasOwn(tables, table)) throw new OpError("Choose a table from this report.");
  const selected = Object.entries(tables).filter(([name]) => !table || name === table);
  return { ...summaryOf(row), series: detail.series, findings: detail.findings?.slice(0, limit),
    table_sizes: Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows.length])),
    tables: Object.fromEntries(selected.map(([name, rows]) => [name, rows.slice(offset, offset + limit)])),
  };
}

async function latestReports(ctx: ToolCtx, site: Site) {
  const access = permitted(ctx, site);
  const query = ctx.env.DB.prepare(
    `SELECT ${header}, json_extract(detail, '$.findings') AS findings FROM site_reports WHERE id IN (
       SELECT (SELECT id FROM site_reports WHERE site_url=?1 AND source=allowed.key AND property=allowed.value ORDER BY day DESC LIMIT 1)
       FROM json_each(?2) AS allowed
     ) ORDER BY source`,
  ).bind(site.site_url, JSON.stringify(access));
  const { results } = await query.all<Head & { findings: string | null }>();
  return { available: Object.keys(access) as Source[], rows: results };
}

async function identified(source: Source, property: string, finding: Finding): Promise<Opportunity> {
  const key = [source, property, finding.kind, finding.query, finding.url, finding.related_url];
  const id = (await sha256Hex(JSON.stringify(key))).slice(0, 24);
  return { ...finding, source, id, status: "open", note: "", revision: 0 };
}

interface Review extends Pick<Opportunity, "status" | "note" | "revision"> { finding_id: string }

async function triage(ctx: ToolCtx, site: Site, items: Opportunity[]) {
  if (!items.length) return [];
  const { results } = await ctx.env.DB.prepare(
    "SELECT finding_id,status,note,revision FROM site_reviews WHERE site_url=?1 AND finding_id IN (SELECT value FROM json_each(?2))",
  ).bind(site.site_url, JSON.stringify(items.map(i => i.id))).all<Review>();
  const reviews = new Map(results.map(({ finding_id, ...review }) => [finding_id, review]));
  return items.map(item => ({ ...item, ...reviews.get(item.id) })).sort((a, b) => b.priority - a.priority);
}

export async function brief(ctx: ToolCtx, args: Args): Promise<Brief> {
  const site = await getSite(ctx, args);
  const { available, rows } = await latestReports(ctx, site);
  const candidates = await Promise.all(rows.flatMap(row => {
    const findings: Finding[] = JSON.parse(row.findings ?? "[]");
    return findings.map(f => identified(row.source, row.property, f));
  }));
  const all = await triage(ctx, site, candidates);
  const active = all.filter(item => !["done", "dismissed"].includes(item.status));
  const limit = integer(args.limit ?? 12, 1, 150, "Limit");
  return { site_url: site.site_url, available, reports: rows.map(summaryOf),
    opportunities: (args.include_reviewed === true ? all : active).slice(0, limit), reviewed: all.length - active.length };
}

export async function reviewFinding(ctx: ToolCtx, args: Args) {
  const { site_url, opportunities } = await brief(ctx, { site_url: args.site_url, limit: 150, include_reviewed: true });
  const item = opportunities.find(f => f.id === args.id);
  if (!item) throw new OpError("Choose a current opportunity for this site.");
  const revision = integer(args.revision, 0, Number.MAX_SAFE_INTEGER, "Revision");
  const status = choice(args.status, REVIEW_STATES);
  const note = textField(args.note ?? item.note, "Review note", 500);
  const row = await ctx.env.DB.prepare(
    `INSERT INTO site_reviews (site_url, finding_id, status, note, updated_at, revision)
     SELECT ?1,?2,?3,?4,?5,1 WHERE ?6=0 OR EXISTS (SELECT 1 FROM site_reviews WHERE site_url=?1 AND finding_id=?2)
     ON CONFLICT(site_url,finding_id) DO UPDATE SET status=excluded.status, note=excluded.note, updated_at=excluded.updated_at, revision=site_reviews.revision+1
     WHERE site_reviews.revision=?6 RETURNING finding_id, status, note, revision`,
  ).bind(site_url, item.id, status, note, nowSec(), revision).first<Review>();
  if (!row) throw new OpError("Another reviewer updated this finding. Reload the brief and try again.");
  return row;
}
