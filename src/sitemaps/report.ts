import { operation, fail, type Steps } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { ReportData } from "../signals/model";
import type { Finding } from "../signals/search";
import { FLAGS, type Review } from "./model";
import { getSitemap, history } from "./store";

function totals(items:Review[]) {
  const sum = (metric:keyof Review["summary"])=>items.reduce((n,r)=>n+(r.summary[metric] ?? 0),0);
  return {
    files:items.length,issues:sum("issues"),missing:items.some(r=>r.file.complete) ? sum("missing") : null,
    child_issues:sum("child_issues"),untracked:sum("untracked"),conflicts:sum("conflicts"),
    date_issues:sum("date_issues"),duplicates:sum("duplicates"),
  };
}

function findingsFor({ file,rows }:Review):Finding[] {
  return rows.map(({url,flags})=>({
    kind:"sitemap_"+flags[0],url,related_url:file.sitemap_url,
    title:FLAGS[flags[0]!],
    evidence:new URL(file.sitemap_url).pathname+" · revision "+file.revision+" · "+flags.map(f=>FLAGS[f]).join(", "),
    priority:flags.includes("excluded") || flags.includes("different_canonical") ? 75 : flags.includes("missing") ? 65 : 45,
    action:"Compare the published sitemap with the saved file and verify intent, canonical and modification dates before changing it.",
  }));
}

export const sitemapSnapshot = operation(function* (ctx:ToolCtx, site_url:string): Steps<ReportData> {
  const { files,next } = yield* history(ctx,{site_url,limit:10});
  if (!files.length) return yield* fail("Save a sitemap in Pages before collecting a report.");
  const items:Review[]=[];
  for (const { sitemap_url,revision } of files)
    items.push(yield* getSitemap(ctx,{site_url,sitemap_url,revision,limit:3}));
  return {
    metrics:totals(items),period:"Latest supplied files and current inventory",
    coverage:(next ? "Limited to the first 10 files in URL order. " : "")+
      "Counts per file. The same page may appear in several files. Missing applies only to complete lists. Up to three findings per file. No live fetch or provider checks.",
    findings:items.flatMap(findingsFor),
    tables:{ Files:items.map(({file,summary})=>({
      url:file.sitemap_url,revision:file.revision,recorded:new Date(file.recorded_at*1000).toISOString(),
      scope:file.kind==="index" ? "Index" : file.complete ? file.directory : "Partial",...summary,
    })) },
  };
});
