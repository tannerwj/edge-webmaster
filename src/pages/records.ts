import { operation, database, fail } from "../effects/program";
import type { ToolCtx } from "../registry";
import { getSite, type Args } from "../sites/store";
import { integer, textField } from "../sites/validate";
import { nowSec, OpError } from "../util";
import { normalizePage } from "./normalize";
import type { PageRecord } from "./model";

type Page = ReturnType<typeof normalizePage>;

function pageBatch(args: Args, site: string, observed: number) {
  if (!Array.isArray(args.pages) || !args.pages.length || args.pages.length > 100)
    throw new OpError("Send between 1 and 100 pages.");
  const pages = args.pages.map(value => normalizePage(value, site, observed));
  if (new Set(pages.map(p => p.url)).size !== pages.length) throw new OpError("Use a single record per URL.");
  if (pages.reduce((sum, p) => sum + p.links.length, 0) > 2500) throw new OpError("Limit each batch to 2,500 internal links.");
  if (JSON.stringify(pages).length > 450000) throw new OpError("This inventory batch is too large. Send fewer pages.");
  return pages;
}

export function savePages(ctx: ToolCtx, site: string, pages: Page[], batch: string, observed: number) {
  return ctx.env.DB.prepare(
    `INSERT INTO site_pages
     (site_url,url,title,topic,intent,expectation,canonical,evidence,content_hash,modified_at,observed_at,links_known,batch)
     SELECT ?1,j.value->>'url',j.value->>'title',j.value->>'topic',j.value->>'intent',j.value->>'expectation',j.value->>'canonical',
       j.value->'evidence',j.value->>'content_hash',j.value->>'modified_at',?3,j.value->>'links_known',?4
     FROM json_each(?2) j LEFT JOIN site_pages p ON p.site_url=?1 AND p.url=j.value->>'url'
     WHERE (p.url IS NULL AND coalesce(j.value->>'revision',0)=0) OR
       (j.value->>'add_only'=0 AND p.observed_at<=?3 AND
       (j.value->>'revision'=p.revision OR (j.value->>'revision' IS NULL AND p.observed_at<?3)))
     ON CONFLICT(site_url,url) DO UPDATE SET title=excluded.title,topic=excluded.topic,intent=excluded.intent,
       expectation=excluded.expectation,canonical=excluded.canonical,evidence=excluded.evidence,content_hash=excluded.content_hash,
       modified_at=excluded.modified_at,observed_at=excluded.observed_at,links_known=excluded.links_known,
       batch=excluded.batch,revision=site_pages.revision+1 RETURNING url,revision`,
  ).bind(site, JSON.stringify(pages), observed, batch);
}

export function linkStatements(ctx: ToolCtx, site: string, batch: string, links: { url:string; links:string[] }[]) {
  if (!links.length) return [];
  const data=JSON.stringify(links);
  return [
    ctx.env.DB.prepare(
      `DELETE FROM site_page_links WHERE site_url=?1 AND source_url IN
       (SELECT url FROM site_pages WHERE site_url=?1 AND batch=?2 AND url IN (SELECT value->>'url' FROM json_each(?3)))`,
    ).bind(site, batch, data),
    ctx.env.DB.prepare(
      `INSERT INTO site_page_links(site_url,source_url,target_url)
       SELECT ?1,p.url,link.value FROM json_each(?3) entry JOIN site_pages p ON p.site_url=?1 AND p.url=entry.value->>'url'
       JOIN json_each(entry.value,'$.links') link WHERE p.batch=?2`,
    ).bind(site, batch, data),
  ];
}

export const recordPages = operation(function* (ctx: ToolCtx, args: Args) {
  const { site_url } = yield* getSite(ctx, args);
  const observed = integer(args.observed_at ?? nowSec(), 1, nowSec() + 300, "Observation time");
  const pages = pageBatch(args, site_url, observed);
  const batch = crypto.randomUUID();
  const links = pages.map(p => ({ url: p.url, links: p.links }));
  const [result] = yield* database(() => ctx.env.DB.batch<{ url: string; revision: number }>([
    savePages(ctx, site_url, pages, batch, observed),
    ...linkStatements(ctx,site_url,batch,links),
  ]));
  if (!result) return yield* fail("No inventory result was returned.");
  const changed = new Set(result.results.map(r => r.url));
  return { saved: changed.size, skipped: pages.length - changed.size, pages: result.results,
    skipped_urls: pages.filter(p => !changed.has(p.url)).map(p => p.url),
    policy: "URL-only additions preserve existing pages. Structured records replace all metadata and links. Older observations and conflicting revisions are skipped." };
});

const pageColumns = `SELECT p.url,p.title,p.topic,p.intent,p.expectation,p.canonical,p.evidence,p.content_hash,
  p.modified_at,p.observed_at,p.links_known,p.revision,
  (SELECT count(*) FROM site_page_links WHERE site_url=p.site_url AND target_url=p.url) AS incoming,
  (SELECT count(*) FROM site_page_links WHERE site_url=p.site_url AND source_url=p.url) AS outgoing,
  (SELECT count(*) FROM site_page_links l JOIN site_pages t ON l.site_url=t.site_url AND t.url=l.target_url
   WHERE l.site_url=p.site_url AND l.source_url=p.url AND t.expectation='gone') AS broken,
  CASE WHEN p.content_hash='' THEN 0 ELSE (SELECT count(*) FROM site_pages t WHERE t.site_url=p.site_url
   AND t.content_hash=p.content_hash AND t.url!=p.url AND t.expectation='index') END AS duplicates
  FROM site_pages p`;

interface Stored extends Omit<PageRecord, "evidence"> { evidence: string }

export const records = operation(function* (ctx: ToolCtx, site: string, limit: number, exact: string = "", after: string = "", recent: boolean = true) {
  const sort = recent ? "p.observed_at DESC,p.url" : "p.url";
  const { results } = yield* database(() => ctx.env.DB.prepare(
    pageColumns + " WHERE p.site_url=?1 AND (?2='' OR p.url=?2) AND p.url>?3 ORDER BY " + sort + " LIMIT ?4",
  ).bind(site, exact, after, limit + 1).all<Stored>());
  const rows: PageRecord[] = results.slice(0, limit).map(row => ({ ...row, evidence: JSON.parse(row.evidence) }));
  return { rows, limited: results.length > limit };
});

export const trackedPages = operation(function* (ctx: ToolCtx, args: Args) {
  const { site_url } = yield* getSite(ctx, args);
  const { rows, limited } = yield* records(ctx, site_url, integer(args.limit ?? 20, 1, 100, "Limit"), "",
    textField(args.after, "After URL", 2048), false);
  return { pages: rows, next: limited ? rows.at(-1)?.url : null };
});

export const linkDetail = operation(function* (ctx: ToolCtx, site: string, url: string, record: PageRecord | null) {
  const query = (sql: string) => ctx.env.DB.prepare(sql).bind(site, url);
  const groups = yield* database(() => ctx.env.DB.batch<{ url: string }>([
    query("SELECT source_url AS url FROM site_page_links WHERE site_url=?1 AND target_url=?2 ORDER BY source_url LIMIT 50"),
    query("SELECT target_url AS url FROM site_page_links WHERE site_url=?1 AND source_url=?2 ORDER BY target_url LIMIT 250"),
    query(`SELECT t.url FROM site_page_links l JOIN site_pages t ON t.site_url=l.site_url AND t.url=l.target_url
      WHERE l.site_url=?1 AND l.source_url=?2 AND t.expectation='gone' LIMIT 50`),
    ctx.env.DB.prepare(`SELECT url FROM site_pages WHERE site_url=?1 AND url!=?2 AND content_hash!='' AND content_hash=?3
      AND expectation='index' LIMIT 25`).bind(site, url, record?.content_hash ?? ""),
    ctx.env.DB.prepare(`SELECT url FROM site_pages p WHERE site_url=?1 AND url!=?2 AND topic!='' AND topic=?3 AND expectation='index'
      AND NOT EXISTS (SELECT 1 FROM site_page_links WHERE site_url=?1 AND source_url=p.url AND target_url=?2)
      ORDER BY intent DESC LIMIT 10`).bind(site, url, record?.topic ?? ""),
  ]));
  const urls = (n: number) => groups[n]!.results.map(r => r.url);
  return { incoming: urls(0), outgoing: urls(1), broken: urls(2), duplicates: urls(3), suggested: urls(4) };
});
