import { operation, database, sha256Hex, fail } from "../effects/program";
import type { ToolCtx } from "../registry";
import { getSite, type Args } from "../sites/store";
import { integer, textField } from "../sites/validate";
import { nowSec } from "../util";
import { directoryFor, publicUrl } from "./validate";
import type { Entry, Expected } from "./model";

export function draftEntries(pages:Expected[], site:string, now:number) {
  const excluded = { expectation:0,canonical:0,private_or_unsupported:0 };
  const entries:Entry[] = [];
  for (const p of pages) {
    if (p.expectation!=="index") { excluded.expectation++; continue; }
    if (p.canonical && p.canonical!==p.url) { excluded.canonical++; continue; }
    try { publicUrl(p.url,site); } catch { excluded.private_or_unsupported++; continue; }
    const date = p.modified_at && p.modified_at<=now ? new Date(p.modified_at*1000).toISOString().slice(0,10) : undefined;
    entries.push({url:p.url,lastmod:date});
  }
  return { excluded,entries };
}

export const draft = operation(function* (ctx: ToolCtx, args: Args) {
  const { site_url } = yield* getSite(ctx,args);
  const directory = directoryFor(args.directory,site_url);
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT url,canonical,modified_at,expectation,revision FROM site_pages
     WHERE site_url=?1 AND substr(url,1,length(?2))=?2 ORDER BY url LIMIT 1501`,
  ).bind(site_url,directory).all<Expected>());
  if (results.length>1500) return yield* fail("Select a smaller directory of at most 1,500 tracked pages.");
  const { entries,excluded } = draftEntries(results,site_url,nowSec());
  const version = yield* sha256Hex(JSON.stringify([directory,entries]));
  const expected = textField(args.version,"Draft version",64);
  if (expected && expected!==version) return yield* fail("The draft changed. Restart from the first row.");
  const offset = integer(args.offset ?? 0,0,1500,"Offset");
  const end = offset+integer(args.limit ?? 25,1,100,"Limit");
  return { site_url,directory,excluded,version,entries:entries.slice(offset,end),total:entries.length,next:end<entries.length ? end : null,
    coverage:"Draft only. From public indexable inventory pages with matching or unspecified canonicals. Lastmod comes only from recorded modification dates. Verify every URL and significant change date before publishing." };
});
