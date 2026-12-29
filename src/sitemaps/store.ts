import * as Effect from "effect/Effect";
import { operation, database, sha256Hex, fail, type Steps } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, integer, textField } from "../sites/validate";
import { nowSec } from "../util";
import { VIEWS, type Entry, type Expected, type FileSpec, type Review, type Saved } from "./model";
import { reconcile, visible } from "./reconcile";
import { fileFor, publicUrl } from "./validate";

const fields = "sitemap_url,revision,recorded_at,kind,directory,complete,total,digest";
type Stored = Omit<Saved,"complete"> & { complete:number; entries:string };
const header = (row:Omit<Stored,"entries">): Saved=>({ ...row,complete:Boolean(row.complete) });

export const history = operation(function* (ctx:ToolCtx, args:Args) {
  const { site_url } = yield* getSite(ctx,args);
  const url = args.sitemap_url ? publicUrl(args.sitemap_url,site_url) : "";
  const after = textField(args.after,"After file",700);
  const before = integer(args.before ?? 1e9,1,1e9,"Before revision");
  const limit = integer(args.limit ?? 25,1,100,"Limit");
  const result = url ? yield* database(() => ctx.env.DB.prepare(
    `SELECT ${fields} FROM site_sitemaps WHERE site_url=?1 AND sitemap_url=?2 AND revision<?3 ORDER BY revision DESC LIMIT ?4`,
  ).bind(site_url,url,before,limit+1).all<Omit<Stored,"entries">>()) : yield* database(() => ctx.env.DB.prepare(
    `SELECT ${fields} FROM site_sitemaps s WHERE site_url=?1 AND sitemap_url>?2 AND revision=(
      SELECT max(revision) FROM site_sitemaps WHERE site_url=?1 AND sitemap_url=s.sitemap_url)
      ORDER BY sitemap_url LIMIT ?3`,
  ).bind(site_url,after,limit+1).all<Omit<Stored,"entries">>());
  const files = result.results.slice(0,limit).map(header);
  const last = files.at(-1);
  return { files,next:last && result.results.length>limit ? (url ? last.revision : last.sitemap_url) : null };
});

const recent = operation(function* (ctx:ToolCtx, site:string, url:string, revision?:number) {
  const rows = yield* database(() => ctx.env.DB.prepare(
    `SELECT ${fields},entries FROM site_sitemaps
     WHERE site_url=?1 AND sitemap_url=?2 AND revision<=?3 ORDER BY revision DESC LIMIT 2`,
  ).bind(site,url,revision ?? 1e9).all<Stored>());
  return rows.results.map(({ entries,...row })=>({ info:header(row),entries:JSON.parse(entries) as Entry[] }));
});

const clean = "length(url)<=700 AND url NOT GLOB '*[?#@]*' AND instr(url,'%40')=0 AND substr(url,length(?1)+1,1)<>'/'";

export const expected = operation(function* (ctx:ToolCtx, site:string, file:FileSpec) {
  const urls = JSON.stringify(file.entries.map(e=>e.url));
  const match = "IN (SELECT value FROM json_each(?2))";
  if (file.kind==="index") {
    const { results } = yield* database(() => ctx.env.DB.prepare(
      `SELECT sitemap_url AS url,kind AS expectation,'' AS canonical,NULL AS modified_at,max(revision) AS revision
       FROM site_sitemaps WHERE site_url=?1 AND sitemap_url ${match} GROUP BY sitemap_url`,
    ).bind(site,urls).all<Expected>());
    return results;
  }
  const scope = file.complete ? "substr(url,1,length(?2))=?2" : "url "+match;
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT url,expectation,canonical,modified_at,revision FROM site_pages
     WHERE site_url=?1 AND ${scope} AND ${clean} LIMIT 1501`,
  ).bind(site,file.complete ? file.directory : urls).all<Expected>());
  if (results.length>1500) return yield* fail("A complete comparison covers up to 1,500 public inventory pages. Use a smaller directory or a partial check.");
  return results;
});

const coverage = "Checked supplied entries against the current public inventory. No site fetch, submission or automated indexing. " +
  "Only a complete URL list can identify omissions in the specified directory. Differences compare the preceding saved revision with the same kind, scope and completeness. " +
  "Removed means absent from this list. A lastmod comparison uses the recorded modification time and UTC days for date-only values.";

const review = operation(function* (ctx:ToolCtx, site:string, file:Saved, entries:Entry[], baseline:Effect.Success<ReturnType<typeof recent>>[number]|undefined, args:Args, preview:boolean): Steps<Review> {
  const spec = { ...file,entries };
  const same = baseline && file.directory===baseline.info.directory && file.kind===baseline.info.kind && file.complete===baseline.info.complete;
  const previous = same ? baseline : undefined;
  const result = reconcile(spec,yield* expected(ctx,site,spec),previous?.entries,nowSec());
  const view = choice(args.view ?? "issues",VIEWS);
  const rows = result.rows.filter(r=>visible(r,view));
  const offset = integer(args.offset ?? 0,0,4000,"Offset");
  const end = offset+integer(args.limit ?? 25,1,100,"Limit");
  return {
    site_url:site,file,preview,previous:previous?.info.revision ?? null,summary:result.summary,coverage,view,
    rows:rows.slice(offset,end),total:rows.length,next:end<rows.length ? end : null,
  };
});

export const getSitemap = operation(function* (ctx:ToolCtx, args:Args) {
  const { site_url } = yield* getSite(ctx,args);
  const url = publicUrl(args.sitemap_url,site_url);
  const revision = args.revision===undefined ? undefined : integer(args.revision,1,1e9,"Revision");
  const [item,prior] = yield* recent(ctx,site_url,url,revision);
  if (!item || (revision && item.info.revision!==revision)) return yield* fail("No saved sitemap at that URL and revision on this site.");
  return yield* review(ctx,site_url,item.info,item.entries,prior,args,false);
});

const persist = operation(function* (ctx:ToolCtx, site:Site, file:Saved, entries:Entry[]) {
  const row = yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO site_sitemaps(site_url,sitemap_url,revision,recorded_at,kind,directory,complete,entries,total,digest)
     SELECT ?1,?2,?3+1,?4,?5,?6,?7,?8,?9,?10 WHERE EXISTS (SELECT 1 FROM sites WHERE site_url=?1 AND revision=?11)
       AND coalesce((SELECT max(revision) FROM site_sitemaps WHERE site_url=?1 AND sitemap_url=?2),0)=?3
     ON CONFLICT DO NOTHING RETURNING revision`,
  ).bind(site.site_url,file.sitemap_url,file.revision,file.recorded_at,file.kind,file.directory,Number(file.complete),
    JSON.stringify(entries),file.total,file.digest,site.revision).first<{revision:number}>());
  if (!row) return yield* fail("The site or sitemap changed. Reload and check the file again.");
  return row.revision;
});

export const preview = operation(function* (ctx:ToolCtx, args:Args, save:boolean) {
  const site = yield* getSite(ctx,args);
  const input = fileFor(site.site_url,args);
  const { entries,...meta } = input;
  const digest = yield* sha256Hex(JSON.stringify(input));
  const [latest] = yield* recent(ctx,site.site_url,input.sitemap_url);
  const revision = latest?.info.revision ?? 0;
  const file = { ...meta,revision,digest,total:entries.length,recorded_at:nowSec() };
  const report = yield* review(ctx,site.site_url,file,entries,latest,args,true);
  if (!save) return report;
  const current = integer(args.revision,0,1e9,"Current revision");
  if (textField(args.digest,"Preview digest",64,true)!==digest) return yield* fail("These entries or options differ from the preview. Check the file again.");
  if (latest?.info.digest===digest) return { file:latest.info,created:false };
  if (current!==revision) return yield* fail("The saved file changed. Check the current version before saving.");
  const saved = yield* persist(ctx,site,file,entries);
  return { file:{ ...file,revision:saved },created:true };
});
