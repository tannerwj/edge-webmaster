import { operation, database, sha256Hex, fail } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, integer } from "../sites/validate";
import { nowSec, OpError } from "../util";
import { range, rowsFor } from "./input";
import { KINDS, type DateRange, type ExportPeriod, type Import, type Tables } from "./model";

const columns = "id,kind,start_date,end_date,imported_at,revision,row_count";
const inRange = "site_url=?1 AND property=?2 AND start_date=?3 AND end_date=?4";
const current = `b.revision=(SELECT max(x.revision) FROM bing_ai_exports x WHERE x.site_url=b.site_url AND x.property=b.property
   AND x.start_date=b.start_date AND x.end_date=b.end_date AND x.kind=b.kind)`;

export function propertyFor(site: Site) {
  if (!site.properties.bing) throw new OpError("Link Bing to this website and grant access to its property first.");
  return site.properties.bing;
}

export const importView = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx,args);
  const property = propertyFor(site);
  if (args.property !== property) return yield* fail("Provide the current linked Bing property exactly as shown in the website context.");
  const period = range(args);
  const kind = choice(args.kind,KINDS);
  const revision = integer(args.revision ?? 0,0,1e9,"Table revision");
  const data = rowsFor(args.rows,kind,period,site.site_url,property);
  const encoded = JSON.stringify(data);
  if (new TextEncoder().encode(encoded).length > 260000) return yield* fail("Use a smaller Bing export.");
  const digest = yield* sha256Hex(encoded);
  const key = [site.site_url,property,period.start_date,period.end_date,kind];
  const inserted = yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO bing_ai_exports(site_url,property,start_date,end_date,kind,id,imported_at,revision,digest,row_count,data)
     SELECT ?1,?2,?3,?4,?5,?6,?7,?8+1,?9,?10,?11
     WHERE EXISTS (SELECT 1 FROM sites WHERE site_url=?1 AND revision=?12)
      AND COALESCE((SELECT max(revision) FROM bing_ai_exports WHERE ${inRange} AND kind=?5),0)=?8
      AND NOT EXISTS(SELECT 1 FROM bing_ai_exports WHERE ${inRange} AND kind=?5 AND revision=?8 AND digest=?9)
     ON CONFLICT DO NOTHING RETURNING ${columns}`,
  ).bind(...key, crypto.randomUUID(), nowSec(), revision, digest, data.length, encoded, site.revision).first<Import>());
  if (inserted) return { created: true, table: inserted };
  const table = yield* database(() => ctx.env.DB.prepare(
    `SELECT ${columns} FROM bing_ai_exports b WHERE ${inRange} AND kind=?5 AND digest=?6 AND ${current}`,
  ).bind(...key,digest).first<Import>());
  if (!table) return yield* fail("Refresh this site and check the latest table revision. Supply the current revision only to replace the whole table.");
  return { created: false, table };
});

export const history = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const property = propertyFor(site);
  const limit = integer(args.limit ?? 15,1,50,"Limit");
  const offset = integer(args.offset ?? 0,0,1e6,"Offset");
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `WITH periods AS (
       SELECT start_date,end_date FROM bing_ai_exports WHERE site_url=?1 AND property=?2 GROUP BY end_date,start_date
       ORDER BY end_date DESC,start_date DESC LIMIT ?3 OFFSET ?4)
     SELECT ${columns} FROM bing_ai_exports b JOIN periods USING(start_date,end_date)
       WHERE site_url=?1 AND property=?2 AND ${current} ORDER BY end_date DESC,start_date DESC,kind`,
  ).bind(site.site_url,property,limit+1,offset).all<Import>());
  const grouped = new Map<string,ExportPeriod>();
  for (const t of results) {
    const key = t.start_date + "/" + t.end_date;
    const period = grouped.get(key) ?? { start_date: t.start_date, end_date: t.end_date, imports: [] };
    period.imports.push(t);
    grouped.set(key,period);
  }
  return { property, periods: [...grouped.values()].slice(0,limit), next: grouped.size > limit ? offset + limit : null };
});

export const latestPeriod = operation(function* (ctx: ToolCtx, root: string, property: string) {
  const result = yield* database(() => ctx.env.DB.prepare(
    "SELECT start_date,end_date FROM bing_ai_exports WHERE site_url=?1 AND property=?2 ORDER BY end_date DESC,start_date DESC LIMIT 1",
  ).bind(root,property).first<DateRange>());
  if (!result) return yield* fail("Import a Bing AI Performance export for this property in AI visibility first.");
  return result;
});

export const readPeriod = operation(function* (ctx: ToolCtx, root: string, property: string, period: DateRange) {
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT ${columns},data FROM bing_ai_exports b WHERE ${inRange} AND ${current} ORDER BY kind`,
  ).bind(root,property,period.start_date,period.end_date).all<Import & { data: string }>());
  const tables: Tables = {};
  const imports = results.map(({ data, ...meta }) => {
    tables[meta.kind] = JSON.parse(data);
    return meta;
  });
  return { period: { ...period, imports }, tables };
});
