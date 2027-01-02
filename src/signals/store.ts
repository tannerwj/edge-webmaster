import * as Effect from "effect/Effect";
import * as Cause from "effect/Cause";
import { operation, database, fail, type Steps } from "../effects/program";
import { logSnapshot } from "../logs/report";
import { sitemapSnapshot } from "../sitemaps/report";
import { navigationSnapshot } from "../navigation/tools";
import { releaseSnapshot } from "../releases/live";
import { evidenceSnapshot } from "../evidence/report";
import { inventorySnapshot } from "../pages/audit";
import { visibilitySnapshot } from "../visibility/reports";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, integer, listField, textField } from "../sites/validate";
import { nowSec, OpError } from "../util";
import { collect } from "./collect";
import { SOURCES, type Source, type ReportData, type Summary, type RefreshResult } from "./model";

export interface Head {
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

export function permitted(ctx: ToolCtx, site: Pick<Site, "site_url" | "properties">): Access {
  const out: Access = {};
  for (const source of keys) {
    const ns = SOURCES[source].provider;
    if (ns === "sites") out[source] = site.site_url;
    else if (ns === "pagespeed") {
      if (!ctx.grants || (ctx.websiteAccess?.get(site.site_url)?.grants ?? ctx.grants).pagespeed) out[source] = site.site_url;
    } else if (site.properties[ns]) out[source] = site.properties[ns];
  }
  return out;
}

export function exactProperty(allowed: Access, source: Source): string {
  const property = allowed[source];
  if (!property) throw new OpError("Link the property in Profile and grant the agent access to this source.");
  return property;
}

export function summaryOf(row: Head): Summary {
  return { id: row.id, source: row.source, day: row.day, captured_at: row.captured_at, ...JSON.parse(row.summary) };
}

const saveReport = operation(function* (ctx: ToolCtx, site: Site, source: Source, property: string, data: ReportData) {
  const { tables, series, findings, ...summary } = data;
  const day = new Date().toISOString().slice(0, 10);
  const detail = JSON.stringify({ tables, series, findings });
  if (new TextEncoder().encode(detail).length > 1500000) return yield* fail("This report is too large to archive. Run a narrower query in Site reports.");
  const record = yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO site_reports (site_url,source,property,id,captured_at,day,summary,detail)
     SELECT ?1,?2,?3,?4,?5,?6,?7,?8 WHERE EXISTS (SELECT 1 FROM sites WHERE site_url=?1 AND revision=?9)
     ON CONFLICT(site_url,source,property,day) DO UPDATE SET captured_at=excluded.captured_at, summary=excluded.summary, detail=excluded.detail
     RETURNING source, id, captured_at, day, summary`,
  ).bind(site.site_url, source, property, crypto.randomUUID(), nowSec(), day, JSON.stringify(summary), detail, site.revision).first<Head>());
  if (!record) return yield* fail("The site changed during collection. Refresh the profile and retry.");
  return summaryOf(record);
});

const collectReport = operation(function* (ctx: ToolCtx, site: Site, source: Source, property: string): Steps<RefreshResult> {
  const report = source === "visibility" ? yield* visibilitySnapshot(ctx, site)
    : source === "evidence" ? yield* evidenceSnapshot(ctx, site)
    : source === "release" ? yield* releaseSnapshot(ctx, site.site_url)
    : source === "logs" ? yield* logSnapshot(ctx,site.site_url)
    : source === "sitemaps" ? yield* sitemapSnapshot(ctx,site.site_url)
    : source === "links" ? yield* navigationSnapshot(ctx,site.site_url)
    : source === "inventory" ? yield* inventorySnapshot(ctx, site.site_url)
    : yield* collect(ctx, site.site_url, source, property);
  return { source, report: yield* saveReport(ctx, site, source, property, report) };
});

export function collectOne(ctx: ToolCtx, site: Site, source: Source, property: string) {
  return Effect.catchCause(collectReport(ctx, site, source, property), cause => {
    const error = Cause.squash(cause);
    const message = error instanceof OpError ? error.message : "Could not collect this source. Check the connection and try again.";
    return Effect.succeed<RefreshResult>({ source, error: message.slice(0, 350) });
  });
}

export const refreshReports = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const access = permitted(ctx, site);
  const sources = listField(args.sources, "sources", keys.length, 20).map(value => choice(value, keys));
  if (!sources.length) return yield* fail("Select at least one source to refresh.");
  const targets = sources.map(source => ({ source, property: exactProperty(access, source) }));
  const results: RefreshResult[] = [];
  for (const t of targets) results.push(yield* collectOne(ctx, site, t.source, t.property));
  return { site_url: site.site_url, results };
});

const header = "id, source, property, captured_at, day, summary";

export const reportHistory = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const source = choice(args.source, keys);
  const property = exactProperty(permitted(ctx, site), source);
  const before = textField(args.before, "Before date", 10) || "9999-12-31";
  const limit = integer(args.limit ?? 30, 1, 100, "Limit");
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT ${header} FROM site_reports WHERE site_url=?1 AND source=?2 AND property=?3 AND day<?4 ORDER BY day DESC LIMIT ?5`,
  ).bind(site.site_url, source, property, before, limit).all<Head>());
  return { history: results.map(summaryOf) };
});

export const getReport = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const source = choice(args.source, keys);
  const property = exactProperty(permitted(ctx, site), source);
  const id = textField(args.id, "Report ID", 50);
  const row = yield* database(() => ctx.env.DB.prepare(
    `SELECT ${header}, detail FROM site_reports WHERE site_url=?1 AND source=?2 AND property=?3 AND (?4='' OR id=?4) ORDER BY day DESC LIMIT 1`,
  ).bind(site.site_url, source, property, id).first<Report>());
  if (!row) return yield* fail("No saved report for this source. Run a refresh to collect one.");
  const detail: ReportData = JSON.parse(row.detail);
  const table = textField(args.table, "Table", 100);
  const offset = integer(args.offset ?? 0, 0, 10000, "Offset");
  const limit = integer(args.limit ?? 25, 1, 100, "Limit");
  const tables = detail.tables ?? {};
  if (table && !Object.hasOwn(tables, table)) return yield* fail("Choose a table from this report.");
  const selected = Object.entries(tables).filter(([name]) => !table || name === table);
  return { ...summaryOf(row), series: detail.series, findings: detail.findings?.slice(0, limit),
    table_sizes: Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows.length])),
    tables: Object.fromEntries(selected.map(([name, rows]) => [name, rows.slice(offset, offset + limit)])),
  };
});
