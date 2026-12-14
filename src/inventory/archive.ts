import type { ToolCtx } from "../registry";
import { getSite, type Args } from "../sites/store";
import { choice, integer, textField } from "../sites/validate";
import { OpError } from "../util";
import { STATES, type Difference, type Receipt, type Details } from "./model";

const cols="id,site_url,label,observed_at,applied_at,digest,summary";
type Stored=Omit<Receipt,"summary"> & { summary:string };
const unpack=(row:Stored):Receipt=>({...row,summary:JSON.parse(row.summary)});

export async function prior(ctx:ToolCtx,site:string,digest:string,hash:string) {
  const row=await ctx.env.DB.prepare(
    `SELECT ${cols},request_hash FROM inventory_syncs WHERE site_url=?1 AND digest=?2`,
  ).bind(site,digest).first<Stored & {request_hash:string}>();
  if (!row) return;
  const {request_hash,...header}=row;
  if (request_hash!==hash) throw new OpError("These observations differ from the reviewed update.");
  return unpack(header);
}

const coverage="Only supplied fields on changed pages are updated. Links replace the complete outgoing list when supplied. Up to three examples per direction. "+
  "Goals, preferred URLs, intent, topics, evidence and unlisted pages stay intact. New pages are skipped unless add_new is true. "+
  "Updating a page revision flags its current answer assignments for review. Missing dates stay as previously recorded. No crawling or publication.";

export function details(items:Difference[],args:Args):Details {
  const start=integer(args.offset ?? 0,0,100,"Offset");
  const end=start+integer(args.limit ?? 20,1,100,"Limit");
  const state=args.state==null ? null : choice(args.state,STATES);
  const rows=state ? items.filter(item=>item.state===state) : items;
  return {rows:rows.slice(start,end),total:rows.length,next:end<rows.length ? end : null,coverage};
}

export async function history(ctx:ToolCtx,args:Args) {
  const { site_url }=await getSite(ctx,args);
  const offset=integer(args.offset ?? 0,0,1e6,"Offset");
  const limit=integer(args.limit ?? 20,1,100,"Limit");
  const {results}=await ctx.env.DB.prepare(
    `SELECT ${cols} FROM inventory_syncs WHERE site_url=?1 ORDER BY applied_at DESC,id LIMIT ?2 OFFSET ?3`,
  ).bind(site_url,limit+1,offset).all<Stored>();
  return {runs:results.slice(0,limit).map(unpack),next:results.length>limit ? offset+limit : null};
}

export async function receipt(ctx:ToolCtx,args:Args) {
  const { site_url }=await getSite(ctx,args);
  const row=await ctx.env.DB.prepare(
    `SELECT ${cols},changes FROM inventory_syncs WHERE site_url=?1 AND id=?2`,
  ).bind(site_url,textField(args.id,"Update ID",80,true)).first<Stored & {changes:string}>();
  if (!row) throw new OpError("No matching inventory update on this site.");
  const { changes,...header }=row;
  return {run:unpack(header),...details(JSON.parse(changes),args)};
}
