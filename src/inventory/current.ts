import { operation, database, fail } from "../effects/program";
import type { ToolCtx } from "../registry";
import { publicUrl } from "../sitemaps/validate";
import type { Batch, Current } from "./model";

export const targets="(SELECT count(*) FROM answer_targets a WHERE a.site_url=p.site_url AND a.url=p.url AND a.page_revision=p.revision)";

export const current = operation(function* (ctx:ToolCtx, batch:Batch) {
  const db=ctx.env.DB;
  const urls=JSON.stringify(batch.pages.map(p=>p.url));
  const links=JSON.stringify(batch.pages.filter(p=>p.links).map(p=>p.url));
  const [pages,list]=(yield* database(() => db.batch([
    db.prepare(
      `SELECT p.url,p.title,p.content_hash,p.modified_at,p.revision,p.observed_at,p.expectation,
         p.links_known,json_array_length(p.evidence) AS evidence_count,${targets} AS targets,
         (SELECT count(*) FROM site_page_links WHERE site_url=p.site_url AND source_url=p.url) AS link_count
       FROM site_pages p WHERE site_url=?1 AND url IN (SELECT value FROM json_each(?2))`,
    ).bind(batch.site_url,urls),
    db.prepare(
      `SELECT source_url,target_url FROM site_page_links WHERE site_url=?1
       AND source_url IN (SELECT value FROM json_each(?2)) AND length(target_url)<=700
       AND target_url NOT GLOB '*[?#@]*' AND instr(target_url,'%40')=0
       ORDER BY source_url,target_url LIMIT 5001`,
    ).bind(batch.site_url,links),
  ]))) as [D1Result<Current>,D1Result<{source_url:string;target_url:string}>];
  if (!pages || !list) return yield* fail("Could not read the inventory.");
  if (list.results.length>5000) return yield* fail("The pages already have over 5,000 links. Compare in smaller batches.");
  const rows=pages.results;
  const byUrl=new Map(rows.map(p=>[p.url,p]));
  for (const row of rows) row.links=[];
  for (const { source_url,target_url } of list.results) {
    const page=byUrl.get(String(source_url));
    if (!page) continue;
    try { page.links.push(publicUrl(target_url,batch.site_url)); } catch { continue; }
  }
  return rows;
});
