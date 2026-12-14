import type { Args } from "../sites/store";
import { integer, listField, textField } from "../sites/validate";
import { publicUrl } from "../sitemaps/validate";
import { isRecord, nowSec, OpError } from "../util";
import type { Batch, Patch } from "./model";

function address(value:unknown,site:string) {
  const raw = textField(value,"Public page",700,true);
  return publicUrl(raw.startsWith("/") ? site.slice(0,-1)+raw : raw,site);
}

function patch(raw:unknown,site:string,at:number):Patch {
  if (!isRecord(raw) || Object.keys(raw).some(k=>!["url","title","content_hash","modified_at","links"].includes(k)))
    throw new OpError("Use url with title, content_hash, modified_at or links. Keep goals, canonical and evidence in the full page record.");
  const url = address(raw.url,site);
  const value:Patch = {url};
  if (raw.title!==undefined) value.title=textField(raw.title,"Title",300,true);
  if (raw.content_hash!==undefined) {
    const hash=textField(raw.content_hash,"SHA-256",64,true).toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new OpError("Use the 64-digit SHA-256 hex digest of the main content.");
    value.content_hash=hash;
  }
  if (raw.modified_at!==undefined) value.modified_at=integer(raw.modified_at,1,at+300,"Modification time");
  if (raw.links!==undefined) {
    const urls = listField(raw.links,"links",250,700).map(v=>address(v,site));
    value.links=[...new Set(urls)].filter(v=>v!==url).sort();
  }
  if (Object.keys(value).length===1) throw new OpError("Include an observation. For URL-only additions, use sites.record_pages.");
  return value;
}

export function input(args:Args,site_url:string):Batch {
  const observed_at=integer(args.observed_at,1,nowSec()+300,"Observation time in Unix seconds");
  const label=textField(args.label,"Build label",160) || "Inventory update";
  if (args.add_new!==undefined && typeof args.add_new!=="boolean") throw new OpError("Use true or false for add_new.");
  if (!Array.isArray(args.pages) || args.pages.length<1 || args.pages.length>100) throw new OpError("Supply 1–100 observed pages.");
  const pages=args.pages.map((p,i)=>{
    try { return patch(p,site_url,observed_at); }
    catch (e) { throw new OpError("Page "+(i+1)+". "+(e instanceof OpError ? e.message : "Check the supplied data.")); }
  });
  if (new Set(pages.map(p=>p.url)).size!==pages.length) throw new OpError("Only one observation per URL.");
  if (pages.reduce((n,p)=>n+(p.links?.length ?? 0),0)>2500) throw new OpError("Use batches of up to 2,500 links.");
  if (new TextEncoder().encode(JSON.stringify(pages)).length>550000) throw new OpError("Use fewer pages in this batch.");
  return {site_url,observed_at,label,add_new:args.add_new===true,pages};
}
