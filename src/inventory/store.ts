import * as Effect from "effect/Effect";
import { operation, database, sha256Hex, fail } from "../effects/program";
import { linkStatements } from "../pages/records";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { textField } from "../sites/validate";
import { nowSec, OpError } from "../util";
import { details,prior } from "./archive";
import { current,targets } from "./current";
import { analyze,changed } from "./diff";
import { input } from "./input";
import type { Batch, Difference, Receipt, Run } from "./model";

const review = operation(function* (ctx:ToolCtx, site:Site, batch:Batch, hash:string) {
  const {rows,summary}=analyze(batch,yield* current(ctx,batch));
  const guard=rows.map(r=>({url:r.url,revision:r.revision,targets:r.targets}));
  const digest=yield* sha256Hex(JSON.stringify([hash,site.revision,guard]));
  const run:Run={site_url:site.site_url,observed_at:batch.observed_at,label:batch.label,digest,summary};
  return {run,rows,guard:JSON.stringify(guard),revision:site.revision,hash};
});

type Plan=Effect.Success<ReturnType<typeof review>>;

function reserve(ctx:ToolCtx,plan:Plan,run:Receipt,rows:Difference[]) {
  const changes=JSON.stringify(rows);
  if (new TextEncoder().encode(changes).length>1400000) throw new OpError("Review this inventory update in smaller batches.");
  return ctx.env.DB.prepare(
    `INSERT INTO inventory_syncs(id,site_url,digest,request_hash,label,observed_at,applied_at,summary,changes)
     SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9 WHERE EXISTS (SELECT 1 FROM sites WHERE site_url=?2 AND revision=?10)
       AND NOT EXISTS (
         SELECT 1 FROM json_each(?11) j LEFT JOIN site_pages p ON p.site_url=?2 AND p.url=j.value->>'url'
         WHERE coalesce(p.revision,0)!=j.value->>'revision' OR ${targets}!=j.value->>'targets'
       ) ON CONFLICT DO NOTHING RETURNING id`,
  ).bind(run.id,run.site_url,run.digest,plan.hash,run.label,run.observed_at,run.applied_at,
    JSON.stringify(run.summary),changes,plan.revision,plan.guard);
}

function updatePages(ctx:ToolCtx,batch:Batch,id:string,rows:Difference[]) {
  const fields=new Map(rows.filter(changed).map(r=>[r.url,r]));
  const pages=batch.pages.filter(p=>fields.has(p.url));
  const links=pages.flatMap(p=>p.links && fields.get(p.url)?.links ? [{url:p.url,links:p.links}] : []);
  const save=ctx.env.DB.prepare(
    `INSERT INTO site_pages
     (site_url,url,title,topic,intent,expectation,canonical,evidence,content_hash,modified_at,observed_at,links_known,batch)
     SELECT ?1,j.value->>'url',coalesce(j.value->>'title',p.title,''),'',3,'index','','[]',
       coalesce(j.value->>'content_hash',p.content_hash,''),coalesce(j.value->>'modified_at',p.modified_at),?3,
       CASE WHEN json_type(j.value,'$.links')='array' THEN 1 ELSE coalesce(p.links_known,0) END,?4
     FROM json_each(?2) j LEFT JOIN site_pages p ON p.site_url=?1 AND p.url=j.value->>'url'
     WHERE EXISTS (SELECT 1 FROM inventory_syncs WHERE site_url=?1 AND id=?4)
     ON CONFLICT(site_url,url) DO UPDATE SET title=excluded.title,content_hash=excluded.content_hash,
       modified_at=excluded.modified_at,observed_at=excluded.observed_at,links_known=excluded.links_known,
       batch=excluded.batch,revision=site_pages.revision+1`,
  ).bind(batch.site_url,JSON.stringify(pages),batch.observed_at,id);
  return [save,...linkStatements(ctx,batch.site_url,id,links)];
}

const repeat = operation(function* (ctx:ToolCtx, batch:Batch, digest:string, hash:string) {
  const run=yield* prior(ctx,batch.site_url,digest,hash);
  if (run) return {run,created:false};
  return yield* fail("This preview is stale or the inputs changed. Plan the inventory update again.");
});

export const preview = operation(function* (ctx:ToolCtx, args:Args) {
  const site=yield* getSite(ctx,args);
  const batch=input(args,site.site_url);
  const {run,rows}=yield* review(ctx,site,batch,yield* sha256Hex(JSON.stringify(batch)));
  return {run,...details(rows,args)};
});

export const apply = operation(function* (ctx:ToolCtx, args:Args) {
  const site=yield* getSite(ctx,args);
  const batch=input(args,site.site_url);
  const hash=yield* sha256Hex(JSON.stringify(batch));
  const digest=textField(args.digest,"Reviewed digest",64,true);
  const plan=yield* review(ctx,site,batch,hash);
  if (plan.run.digest!==digest) return yield* repeat(ctx,batch,digest,hash);
  if (plan.run.summary.blocked) return yield* fail("Resolve blocked pages before applying any updates.");
  if (!plan.rows.some(changed)) return yield* fail("No updates to apply. Unchanged pages keep their existing revision.");
  const run:Receipt={...plan.run,id:crypto.randomUUID(),applied_at:nowSec()};
  const [saved]=yield* database(() => ctx.env.DB.batch([
    reserve(ctx,plan,run,plan.rows),
    ...updatePages(ctx,batch,run.id,plan.rows),
  ]));
  if (!saved?.results.length) return yield* repeat(ctx,batch,digest,hash);
  return {run,created:true};
});
