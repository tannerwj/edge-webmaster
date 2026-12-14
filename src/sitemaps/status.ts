import type { ToolCtx } from "../registry";
import { providerReader } from "../signals/collect";
import { getSite, type Args } from "../sites/store";
import { choice, listField } from "../sites/validate";
import { isRecord, OpError, str } from "../util";
import type { Remote, Status } from "./model";
import { publicUrl } from "./validate";

const providers = ["gsc","bing"] as const;

function count(value:unknown) {
  if (typeof value!=="number" && !/^\d+$/.test(str(value))) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n>=0 ? n : null;
}

function time(value:unknown) {
  const raw = str(value);
  const ms = /^\/Date\((\d+)(?:[+-]\d{4})?\)\/$/.exec(raw);
  const t = ms ? Number(ms[1]) : Date.parse(raw);
  return Number.isFinite(t) && t>0 && t<9e15 ? Math.floor(t/1000) : null;
}

function google(row:Args, url:string):Remote {
  const errors = count(row.errors);
  const warnings = count(row.warnings);
  const state = errors ? "Errors" : row.isPending===true ? "Pending" : warnings ? "Warnings" : "Reported";
  const web = Array.isArray(row.contents) ? row.contents.find(c=>isRecord(c) && c.type==="web") : undefined;
  return { provider:"gsc",url,state,errors,warnings,index:typeof row.isSitemapsIndex==="boolean" ? row.isSitemapsIndex : null,
    submitted:time(row.lastSubmitted),last_read:time(row.lastDownloaded),count:count(web?.submitted) };
}

function bing(row:Args, url:string):Remote {
  const status = str(row.Status);
  const state = /^[a-z][a-z _-]{0,39}$/i.test(status) ? status : "Reported";
  const type = str(row.Type).toLowerCase().replaceAll(" ","");
  return { provider:"bing",url,state,errors:null,warnings:null,index:type==="sitemapindex" ? true : type==="sitemap" ? false : null,
    submitted:time(row.Submitted),last_read:time(row.LastCrawled),count:count(row.UrlCount) };
}

function inScope(url:string, mapping:string) {
  if (mapping.startsWith("sc-domain:")) return true;
  const base = new URL(mapping);
  return url===base.href || url.startsWith(base.href.endsWith("/") ? base.href : base.href+"/");
}

export function remoteRows(data:unknown, provider:Remote["provider"], site:string, mapping:string) {
  const rows = provider==="gsc" && isRecord(data) ? data.sitemap ?? [] : data;
  if (!Array.isArray(rows)) throw new OpError("Unexpected sitemap payload.");
  const result:Remote[] = [];
  for (const row of rows) {
    if (!isRecord(row)) continue;
    let url:string;
    try { url=publicUrl(provider==="gsc" ? row.path : row.Url,site); } catch { continue; }
    if (!inScope(url,mapping)) continue;
    result.push(provider==="gsc" ? google(row,url) : bing(row,url));
    if (result.length>100) break;
  }
  return {provider,rows:result.slice(0,100),more:result.length>100};
}

export async function status(ctx:ToolCtx, args:Args) {
  const site = await getSite(ctx,args);
  const requested = args.providers===undefined ? providers.filter(p=>site.properties[p]) :
    listField(args.providers,"Providers",2,10).map(k=>choice(k,providers));
  if (!requested.length || requested.some(p=>!site.properties[p])) throw new OpError("Link and grant the requested Google or Bing property first.");
  const results = await Promise.all(requested.map(async (provider):Promise<Status>=>{
    const property = site.properties[provider]!;
    const read = providerReader(ctx,provider==="gsc" ? "search" : "bing",property);
    try { return remoteRows(await read("list_sitemaps"),provider,site.site_url,property); }
    catch { return { provider,rows:[],error:"Could not list sitemaps. Check the provider connection, property access and quota." }; }
  }));
  return { site_url:site.site_url,results,
    coverage:"Latest provider listings for public HTTPS files on this exact host within the linked property. Google counts submitted web URLs. Bing counts URLs in a top-level feed. File processing does not establish URL indexing. Missing dates and counts are unknown." };
}
