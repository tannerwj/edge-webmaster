import { requestTraffic } from "../packs/cloudflare";
import type { ToolCtx } from "../registry";
import { siteTool } from "../sites/definition";
import { getSite } from "../sites/store";
import { OpError } from "../util";
import { publicPath, selectTraffic, siteInZone, trafficFields, type Selection } from "./request";

async function inventory(ctx: ToolCtx, selected: Selection) {
  const url = selected.page ? selected.site.slice(0,-1) + selected.page : "";
  const { results } = await ctx.env.DB.prepare(
    `SELECT url FROM site_pages WHERE site_url=?1 AND expectation='index' AND length(url)<=700
     AND (?2='' OR url=?2) AND url NOT GLOB '*[?#@]*' AND instr(url,'%40')=0
     AND substr(url,length(?1)+1,1)<>'/' ORDER BY intent DESC,observed_at DESC,url LIMIT 50`,
  ).bind(selected.site,url).all<{ url: string }>();
  if (url && results.length !== 1) throw new OpError("Choose a public page marked for indexing in this site's inventory.");
  if (url) return;
  let bytes = 0;
  for (const entry of results) {
    const path = publicPath(entry.url,selected.site);
    bytes += path.length;
    if (bytes > 12000) break;
    selected.paths.push(path);
  }
}

async function reportFor(ctx: ToolCtx, property: string, selected: Selection) {
  siteInZone(property,new URL(selected.site).hostname);
  await inventory(ctx,selected);
  return requestTraffic(ctx.env,property,selected);
}

export function httpSnapshot(ctx: ToolCtx, site: string, property: string) {
  return reportFor(ctx,property,selectTraffic(site,{}));
}

export const httpTool = siteTool("http_activity",
  "Investigate HTTP requests and errors at Cloudflare for this exact host or one public, indexable inventory URL. Compare adjacent hours without saving. Host breakdowns cover up to 50 tracked paths by intent and recency. Provider read quota applies.",
  async (ctx,args) => {
    const site = await getSite(ctx,args);
    const zone = site.properties.cloudflare;
    if (!zone) throw new OpError("Link and grant the Cloudflare zone for this website to read HTTP traffic.");
    const selected = selectTraffic(site.site_url,args);
    const report = await reportFor(ctx,zone,selected);
    return { site_url: selected.site, path: selected.page || null, ...report };
  }, trafficFields);
