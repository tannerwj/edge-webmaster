import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { textField } from "../sites/validate";
import { nowSec, OpError, sha256Hex } from "../util";
import { prepare, request, type Request } from "./prepare";
import { saved, view } from "./read";

async function replay(ctx: ToolCtx, root: string, key: string, digest: string) {
  const prior = await ctx.env.DB.prepare("SELECT id,digest FROM release_checks WHERE site_url=?1 AND external_id=?2")
    .bind(root,key).first<{ id: string; digest: string }>();
  if (prior && prior.digest !== digest) throw new OpError("This external ID belongs to a different release check.");
  return prior?.id;
}

async function insert(ctx: ToolCtx, site: Site, data: Request, key: string, signature: string) {
  const { check, pages } = await prepare(ctx, site, data);
  const detail = JSON.stringify(pages);
  if (new TextEncoder().encode(detail).length > 1500000) throw new OpError("The release evidence is too large. Check a narrower URL prefix.");
  const db = ctx.env.DB;
  const id = crypto.randomUUID();
  const { site_url, stage, label, prefix, complete, change_id, baseline_id, observed_at, ...counts } = check;
  const [written] = await db.batch([
    db.prepare(
      `INSERT INTO release_checks(id,site_url,external_id,digest,stage,label,prefix,complete,change_id,baseline_id,observed_at,created_at,summary)
       SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13 WHERE EXISTS (SELECT 1 FROM sites WHERE site_url=?2 AND revision=?14)
       ON CONFLICT(site_url,external_id) DO NOTHING`,
    ).bind(id, site_url, key, signature, stage, label, prefix, Number(complete), change_id, baseline_id, observed_at, nowSec(),
      JSON.stringify({ ...counts, id: undefined, external_id: undefined, created_at: undefined }), site.revision),
    db.prepare(
      `INSERT INTO release_pages(check_id,site_url,url,stage,observed_at,outcome,detail)
       SELECT c.id,c.site_url,j.value->>'url',c.stage,c.observed_at,j.value->>'outcome',j.value
        FROM release_checks c JOIN json_each(?2) j WHERE c.id=?1`,
    ).bind(id, detail),
  ]);
  return written?.meta.changes === 1 ? id : undefined;
}

export async function recordRelease(ctx: ToolCtx, args: Args) {
  const site = await getSite(ctx, args);
  const data = request(site,args);
  const key = textField(args.external_id, "External ID", 160, true);
  if (!/^[\w.:/@+-]+$/.test(key)) throw new OpError("Use a stable release ID without spaces.");
  const digest = await sha256Hex(JSON.stringify({ ...data, observed_at: args.observed_at ?? null }));
  const lookup = () => replay(ctx, site.site_url, key, digest);
  const prior = await lookup();
  const created = prior ? undefined : await insert(ctx, site, data, key, digest);
  const id = prior ?? created ?? await lookup();
  if (!id) throw new OpError("Site changed while preparing the release. Reload and retry.");
  const { check, pages } = await saved(ctx, site.site_url, id);
  return { created: !!created, ...await view(ctx, site, check, pages, args) };
}
