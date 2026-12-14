import type { ToolCtx } from "../registry";
import { getSite, type Args } from "../sites/store";
import { integer } from "../sites/validate";
import { publicUrl } from "../sitemaps/validate";
import { sha256Hex } from "../util";
import type { ScopePage } from "./model";

export async function inventory(ctx:ToolCtx,site_url:string) {
  const {results}=await ctx.env.DB.prepare(
    `SELECT url FROM site_pages WHERE site_url=?1 AND length(url)<=700 AND url NOT GLOB '*[?#@]*'
       AND instr(url,'%40')=0 AND substr(url,length(?1)+1,1)<>'/'
     ORDER BY intent DESC,observed_at DESC,url LIMIT 201`,
  ).bind(site_url).all<{url:string}>();
  const paths:string[]=[];
  for (const item of results.slice(0,200)) {
    try { paths.push(new URL(publicUrl(item.url,site_url)).pathname); } catch { continue; }
  }
  paths.sort();
  return {site_url,paths,limited:results.length>200,version:await sha256Hex(JSON.stringify([site_url,paths]))};
}

export async function scope(ctx:ToolCtx,args:Args):Promise<ScopePage> {
  const {site_url}=await getSite(ctx,args);
  const data=await inventory(ctx,site_url);
  const offset=integer(args.offset ?? 0,0,200,"Offset");
  const end=offset+integer(args.limit ?? 25,1,200,"Limit");
  return {...data,paths:data.paths.slice(offset,end),total:data.paths.length,next:end<data.paths.length ? end : null};
}
