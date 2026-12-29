import * as Effect from "effect/Effect";
import { operation, database, sha256Hex, fail, type Steps } from "../effects/program";
import type { ToolCtx } from "../registry";
import { getSite, type Args } from "../sites/store";
import { integer, textField } from "../sites/validate";
import { nowSec, OpError } from "../util";
import { logDay, parseAggregate } from "./input";
import type { Header, Logged } from "./model";
import { inventory } from "./scope";

const cols="day,format,revision,digest,imported_at,complete,totals";
type Stored=Omit<Header,"totals"|"complete"> & {totals:string;complete:number};
const header=(row:Stored):Header=>({...row,complete:!!row.complete,totals:JSON.parse(row.totals)});

export const saved = operation(function* (ctx:ToolCtx, site:string, day: string = "", revision?:number): Steps<Logged|null> {
  const row=yield* database(() => ctx.env.DB.prepare(
    `SELECT ${cols},pages,agents FROM site_log_days WHERE site_url=?1 AND (?2='' OR day=?2)
       AND (?3 IS NULL OR revision=?3) ORDER BY day DESC,revision DESC LIMIT 1`,
  ).bind(site,day,revision ?? null).first<Stored & {pages:string;agents:string}>());
  if (!row) return null;
  const {pages,agents,...info}=row;
  return {...header(info),pages:JSON.parse(pages),agents:JSON.parse(agents)};
});

export const history = operation(function* (ctx:ToolCtx, args:Args) {
  const {site_url}=yield* getSite(ctx,args);
  const day=args.day ? logDay(args.day) : "";
  const offset=integer(args.offset ?? 0,0,1e6,"Offset");
  const limit=integer(args.limit ?? 14,1,100,"Limit");
  const scope=day ? "day=?4" : "revision=(SELECT max(revision) FROM site_log_days WHERE site_url=?1 AND day=l.day)";
  const sql=ctx.env.DB.prepare(
    `SELECT ${cols} FROM site_log_days l WHERE site_url=?1 AND ${scope} ORDER BY day DESC,revision DESC LIMIT ?2 OFFSET ?3`,
  );
  const {results}=yield* database(() => (day ? sql.bind(site_url,limit+1,offset,day) : sql.bind(site_url,limit+1,offset)).all<Stored>());
  return {days:results.slice(0,limit).map(header),next:results.length>limit ? offset+limit : null};
});

const prepare = operation(function* (ctx:ToolCtx, args:Args) {
  const site=yield* getSite(ctx,args);
  const {day,format,complete,totals,pages,agents,version}=parseAggregate(args.aggregate);
  const scope=yield* inventory(ctx,site.site_url);
  if (version!==scope.version) return yield* fail("The inventory list changed. Summarize the logs locally again.");
  const mapped=pages.map(({index,...counts})=>{
    const path=scope.paths[index];
    if (!path) throw new OpError("Unknown page number for this website.");
    return {page:site.site_url.slice(0,-1)+path,...counts};
  });
  const current=yield* saved(ctx,site.site_url,day);
  const body={day,format,complete,totals,pages:mapped,agents};
  const digest=yield* sha256Hex(JSON.stringify([site.site_url,body]));
  return {site,current,digest,body};
});

const persist = operation(function* (ctx:ToolCtx, data:Effect.Success<ReturnType<typeof prepare>>, revision:number) {
  const {body,site,digest}=data;
  const {day,format,complete,totals,pages,agents}=body;
  return yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO site_log_days(site_url,day,revision,imported_at,format,complete,digest,totals,pages,agents)
     SELECT ?1,?2,?3+1,?4,?5,?6,?7,?8,?9,?10 WHERE EXISTS (SELECT 1 FROM sites WHERE site_url=?1 AND revision=?11)
       AND coalesce((SELECT max(revision) FROM site_log_days WHERE site_url=?1 AND day=?2),0)=?3
     ON CONFLICT DO NOTHING RETURNING ${cols}`,
  ).bind(site.site_url,day,revision,nowSec(),format,Number(complete),digest,JSON.stringify(totals),JSON.stringify(pages),
    JSON.stringify(agents),site.revision).first<Stored>());
});

export const review = operation(function* (ctx:ToolCtx, args:Args, write:boolean) {
  const data=yield* prepare(ctx,args);
  const {body,current,digest}=data;
  const revision=current?.revision ?? 0;
  const identical=current?.digest===digest;
  if (!write) return {digest,revision,identical,previous:current?.totals ?? null,totals:body.totals,
    matched_pages:body.pages.length,matched_requests:body.pages.reduce((n,p)=>n+p.requests,0)};
  if (textField(args.digest,"Preview digest",64,true)!==digest) return yield* fail("Counts differ from the preview. Preview again.");
  const expected=integer(args.revision,0,1e9,"Current revision");
  if (identical) {
    const {pages:_,agents:__,...info}=current;
    return {saved:info,created:false};
  }
  if (expected!==revision) return yield* fail("The current day changed. Review its totals before replacing.");
  const result=yield* persist(ctx,data,revision);
  if (!result) return yield* fail("Another save or site change occurred. Review the latest totals.");
  return {saved:header(result),created:true};
});
