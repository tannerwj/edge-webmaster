import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, integer, textField } from "../sites/validate";
import { nowSec, OpError, sha256Hex } from "../util";
import { REVIEW_STATES, type Brief, type Opportunity, type Summary } from "./model";
import type { Finding } from "./search";
import { permitted, summaryOf, type Head } from "./store";
import { conditionState, nextDue, thresholdFinding, type Watch } from "./monitoring";

type SiteRef = Pick<Site, "site_url" | "properties">;
interface Latest extends Head {
  site_url: string;
  findings: string | null;
  watch_id: string | null;
  every_days: number;
  rule: string | null;
  last_attempt: number | null;
  last_failure: string | null;
  lease_until: number;
}

async function latest(ctx: ToolCtx, sites: SiteRef[]) {
  const allowed = Object.fromEntries(sites.map(site => [site.site_url, permitted(ctx, site)]));
  const { results } = await ctx.env.DB.prepare(
    `SELECT s.key AS site_url, permission.key AS source, permission.value AS property,
       r.id,r.captured_at,r.day,r.summary,json_extract(r.detail,'$.findings') AS findings,
       w.id AS watch_id,w.every_days,w.rule,w.last_attempt,w.last_failure,w.lease_until
     FROM json_each(?1) s JOIN json_each(s.value) permission
     LEFT JOIN site_reports r ON r.id=(
       SELECT id FROM site_reports WHERE site_url=s.key AND source=permission.key
       AND property=permission.value ORDER BY day DESC LIMIT 1)
     LEFT JOIN site_monitors w ON w.site_url=s.key AND w.source=permission.key AND w.property=permission.value`,
  ).bind(JSON.stringify(allowed)).all<Latest>();
  return results;
}

async function identified(row: Latest, finding: Finding): Promise<Opportunity> {
  const key = [row.source, row.property, finding.kind, finding.query, finding.url, finding.related_url];
  if (finding.kind === "threshold") key.push(row.watch_id ?? "", row.day);
  const id = (await sha256Hex(JSON.stringify(key))).slice(0, 24);
  return { ...finding, source: row.source, id, status: "open", note: "", revision: 0 };
}

interface Review extends Pick<Opportunity, "status" | "note" | "revision"> { site_url: string; finding_id: string; task_id: string | null }

async function triage(ctx: ToolCtx, briefs: Brief[]) {
  const ids = Object.fromEntries(briefs.map(b => [b.site_url, b.opportunities.map(item => item.id)]));
  const { results } = await ctx.env.DB.prepare(
    `SELECT s.key AS site_url,f.value AS finding_id,COALESCE(r.status,'open') AS status,
       COALESCE(r.note,'') AS note,COALESCE(r.revision,0) AS revision,t.id AS task_id
       FROM json_each(?1) s JOIN json_each(s.value) f
       LEFT JOIN site_reviews r ON r.site_url=s.key AND r.finding_id=f.value
       LEFT JOIN site_tasks t ON t.site_url=s.key AND t.finding_id=f.value AND t.finding_id!='' AND t.state NOT IN ('done','cancelled')
       WHERE r.finding_id IS NOT NULL OR t.id IS NOT NULL`,
  ).bind(JSON.stringify(ids)).all<Review>();
  const reviews = new Map(results.map(r => [r.site_url + r.finding_id, r]));
  for (const brief of briefs) {
    for (const item of brief.opportunities) {
      const review = reviews.get(brief.site_url + item.id);
      if (!review) continue;
      Object.assign(item, { status: review.status, note: review.note, revision: review.revision });
      if (review.task_id) item.task_id = review.task_id;
      if (finished(item)) brief.reviewed++;
    }
    brief.opportunities.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  }
}

function watchFor(row: Latest, summary?: Summary): Watch {
  const rule = JSON.parse(row.rule ?? "null");
  const success = summary && summary.captured_at >= (row.last_attempt ?? 0);
  const due_at = nextDue(summary?.captured_at, row.every_days, row.lease_until);
  return { source: row.source, id: row.watch_id!, every_days: row.every_days, rule, state: conditionState(rule, summary),
    last_attempt: row.last_attempt, last_failure: success ? null : row.last_failure, due_at, due: due_at <= nowSec() };
}

async function createBrief(site: SiteRef, rows: Latest[]) {
  const reports: Summary[] = [];
  const watches: Watch[] = [];
  const candidates: Promise<Opportunity>[] = [];
  for (const row of rows) {
    const report = row.id ? summaryOf(row) : undefined;
    if (report) reports.push(report);
    const findings: Finding[] = JSON.parse(row.findings ?? "[]");
    if (row.watch_id) {
      const watch = watchFor(row, report);
      watches.push(watch);
      if (report) findings.push(...thresholdFinding(watch, report));
    }
    candidates.push(...findings.map(f => identified(row, f)));
  }
  reports.sort((a, b) => a.source.localeCompare(b.source));
  return { site_url: site.site_url, available: rows.map(row => row.source), reports, watches,
    opportunities: await Promise.all(candidates), reviewed: 0 };
}

function finished(item: Opportunity) {
  return item.status === "done" || item.status === "dismissed";
}

export async function siteBriefs(ctx: ToolCtx, sites: SiteRef[], includeReviewed = false) {
  const rows = await latest(ctx, sites);
  const briefs = await Promise.all(sites.map(site => createBrief(site, rows.filter(row => row.site_url === site.site_url))));
  if (briefs.some(b => b.opportunities.length)) await triage(ctx, briefs);
  if (!includeReviewed) for (const item of briefs) item.opportunities = item.opportunities.filter(o => !finished(o));
  return briefs;
}

export async function brief(ctx: ToolCtx, args: Args): Promise<Brief> {
  const site = await getSite(ctx, args);
  const result = (await siteBriefs(ctx, [site], args.include_reviewed === true))[0]!;
  result.opportunities = result.opportunities.slice(0, integer(args.limit ?? 12, 1, 150, "Limit"));
  return result;
}

export async function opportunity(ctx:ToolCtx,args:Args) {
  const site=await getSite(ctx,args);
  const [view]=await siteBriefs(ctx,[site],true);
  const item=view?.opportunities.find(f=>f.id===args.id);
  if (!item) throw new OpError("Choose a current opportunity for this site.");
  return {site_url:site.site_url,item,report:view?.reports.find(r=>r.source===item.source)};
}

export async function reviewFinding(ctx: ToolCtx, args: Args) {
  const { site_url, item } = await opportunity(ctx,args);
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
