import * as Effect from "effect/Effect";
import { operation, fail, type Steps } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { Metrics, ReportData } from "../signals/model";
import type { Finding } from "../signals/search";
import { dayOffset } from "../signals/period";
import { getSite, type Args } from "../sites/store";
import { choice, integer, textField } from "../sites/validate";
import { str } from "../util";
import { days, prior, range, rowId } from "./input";
import { KINDS, VIEWS, type BingAIReport, type DateRange, type Row, type Tables } from "./model";
import { latestPeriod, propertyFor, readPeriod } from "./store";

export function totals(tables: Tables, period: DateRange): Metrics {
  const daily = tables.daily;
  const full = daily?.length === days(period);
  const sum = full ? daily.reduce((n,r) => n + r.citations,0) : null;
  const average = full && daily.every(r => typeof r.cited_pages === "number") ?
    daily.reduce((n,r) => n + Number(r.cited_pages),0) / daily.length : null;
  return {
    citations: sum, average_cited_pages: average, days_reported: daily?.length ?? null, page_rows: tables.pages?.length ?? null,
    query_rows: tables.queries?.length ?? null, mapping_rows: tables.pairs?.length ?? null,
  };
}

export function paired(now: Tables, before: Tables, period: DateRange) {
  const joined: Tables = {};
  for (const kind of KINDS) {
    const current = now[kind];
    if (!current) continue;
    const lookup = new Map((before[kind] ?? []).map(row => [rowId(row),row]));
    joined[kind] = current.map(row => {
      const key = kind === "daily" ? rowId({ ...row, date: dayOffset(str(row.date),-days(period)) }) : rowId(row);
      const old = lookup.get(key);
      return { ...row, prior_citations: old?.citations ?? null, change: old ? row.citations - old.citations : null };
    });
  }
  return joined;
}

function losses(rows: Row[], byPage: boolean): Finding[] {
  return rows.filter(r => Number(r.prior_citations) >= 5 && Number(r.prior_citations) >= r.citations * 2).map(r => ({
    kind: byPage ? "bing_ai_page" : "bing_ai_query", priority: Math.min(88, 48 + Math.round(12 * Math.log10(1 - Number(r.change)))),
    title: byPage ? "Review a drop in Bing AI page citations" : "Check a grounding query with fewer citations",
    url: byPage ? str(r.page) : undefined, query: byPage ? undefined : str(r.query),
    evidence: "Bing’s two exported samples show " + r.prior_citations + " and " + r.citations + " citations for this " + (byPage ? "page." : "query."),
    action: "Inspect reported pages, query intent and recent changes. Check indexing and other sources before attributing the decline.",
  }));
}

const guidance = "Bing dashboard exports are sampled. Grounding queries describe phrases used during retrieval. " +
  "Page, query, mapping and timeline counts may differ. Only complete daily exports contribute a period total. " +
  "Changes use matched rows in the immediately preceding equal period. Missing rows are unknown. Citation counts do not indicate rank, clicks or recommendations.";

export const reportFor = operation(function* (ctx: ToolCtx, root: string, property: string, requested?: DateRange): Steps<BingAIReport> {
  const period = requested ?? (yield* latestPeriod(ctx,root,property));
  const [current, previous] = yield* Effect.all([
    readPeriod(ctx, root, property, period), readPeriod(ctx, root, property, prior(period)),
  ], { concurrency: 4 });
  if (!current.period.imports.length) return yield* fail("No Bing AI exports for this range. Check your exact property and dates.");
  const tables = paired(current.tables,previous.tables,period);
  const findings = [...losses(tables.pages ?? [],true),...losses(tables.queries ?? [],false)]
    .sort((a,b) => b.priority - a.priority).slice(0,30);
  return { site_url: root, property, current: current.period, prior: previous.period, coverage: guidance,
    metrics: totals(current.tables,current.period), previous: totals(previous.tables,previous.period), tables, findings,
    counts: Object.fromEntries(Object.entries(tables).map(([k,v]) => [k,v.length])) };
});

export const bingAI = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx,args);
  const selected = args.kind ? [choice(args.kind,KINDS)] : KINDS;
  const offset = integer(args.offset ?? 0,0,1000,"Offset");
  const limit = integer(args.limit ?? 10,1,100,"Limit");
  const filter = textField(args.search,"Filter",400).toLowerCase();
  const period = args.start_date === undefined && args.end_date === undefined ? undefined : range(args);
  const result = yield* reportFor(ctx,site.site_url,propertyFor(site),period);
  const visible: Tables = {};
  const matched: Record<string,number> = {};
  for (const key of selected) {
    const rows = result.tables[key];
    if (!rows) continue;
    const matches = rows.filter(r => !filter || [r.page,r.query,r.date,r.intent,r.topic].some(v => str(v).toLowerCase().includes(filter)));
    visible[key] = matches.slice(offset,offset+limit);
    matched[key] = matches.length;
  }
  return { ...result, matched, tables: visible, findings: result.findings.slice(0,5),
    next: Object.values(matched).some(n => n > offset + limit) ? offset + limit : null };
});

export const bingSnapshot = operation(function* (ctx: ToolCtx, site: string, property: string): Steps<ReportData> {
  const result = yield* reportFor(ctx,site,property);
  const { current, prior: previous, metrics, findings } = result;
  const tables = Object.fromEntries(Object.entries(result.tables).map(([key, rows]) => [VIEWS[key as keyof Tables], rows]));
  const dates = (p: DateRange) => p.start_date + " – " + p.end_date;
  return { period: dates(current), metrics, previous: previous.imports.length ? result.previous : undefined,
    coverage: result.coverage + " Prior period " + dates(previous) + ".",
    tables: { ...tables, Imports: [...current.imports,...previous.imports].map(item => ({ ...item })) }, findings };
});
