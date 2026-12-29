import { operation, database, fail } from "../effects/program";
import { requestTraffic } from "../packs/cloudflare";
import type { ToolCtx } from "../registry";
import { siteTool } from "../sites/definition";
import { getSite } from "../sites/store";
import { publicPath, selectTraffic, siteInZone, trafficFields, type Selection } from "./request";

const inventory = operation(function* (ctx: ToolCtx, selected: Selection) {
  const url = selected.page ? selected.site.slice(0,-1) + selected.page : "";
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT url FROM site_pages WHERE site_url=?1 AND expectation='index' AND length(url)<=700
     AND (?2='' OR url=?2) AND url NOT GLOB '*[?#@]*' AND instr(url,'%40')=0
     AND substr(url,length(?1)+1,1)<>'/' ORDER BY intent DESC,observed_at DESC,url LIMIT 50`,
  ).bind(selected.site,url).all<{ url: string }>());
  if (url && results.length !== 1) return yield* fail("Choose a public page marked for indexing in this site's inventory.");
  if (url) return;
  let bytes = 0;
  for (const entry of results) {
    const path = publicPath(entry.url,selected.site);
    bytes += path.length;
    if (bytes > 12000) break;
    selected.paths.push(path);
  }
});

const reportFor = operation(function* (ctx: ToolCtx, property: string, selected: Selection) {
  siteInZone(property,new URL(selected.site).hostname);
  yield* inventory(ctx,selected);
  return yield* requestTraffic(ctx.env,property,selected);
});

export function httpSnapshot(ctx: ToolCtx, site: string, property: string) {
  return reportFor(ctx,property,selectTraffic(site,{}));
}

export const httpTool = siteTool("http_activity",
  "Investigate HTTP requests and errors at Cloudflare for this exact host or one public, indexable inventory URL. Compare adjacent hours without saving. Host breakdowns cover up to 50 tracked paths by intent and recency. Provider read quota applies.",
  operation(function* (ctx, args) {
    const site = yield* getSite(ctx,args);
    const zone = site.properties.cloudflare;
    if (!zone) return yield* fail("Link and grant the Cloudflare zone for this website to read HTTP traffic.");
    const selected = selectTraffic(site.site_url,args);
    const report = yield* reportFor(ctx,zone,selected);
    return { site_url: selected.site, path: selected.page || null, ...report };
  }), trafficFields);
