import { brandKey, brandList } from "../visibility/brands";
import { PACKS } from "../packs";
import type { ToolCtx } from "../registry";
import { SOURCES, type Source } from "../signals/model";
import { permitted } from "../signals/store";
import { siteTool } from "./definition";
import type { Integration, Readiness } from "./discovery-model";
import { PROVIDERS, type Site } from "./model";
import { getSite, type Args } from "./store";

interface Last { source: Source; captured: number | null }
async function recent(ctx: ToolCtx, site: Site) {
  const { results } = await ctx.env.DB.prepare(
    `SELECT a.key AS source,(SELECT captured_at FROM site_reports r WHERE r.site_url=?1 AND r.source=a.key
       AND r.property=a.value ORDER BY day DESC LIMIT 1) AS captured FROM json_each(?2) a`,
  ).bind(site.site_url, JSON.stringify(permitted(ctx, site))).all<Last>();
  return results;
}

async function coverage(ctx: ToolCtx, site: Site) {
  return (await ctx.env.DB.prepare(
    `SELECT (SELECT count(*) FROM site_pages WHERE site_url=?1 AND expectation!='gone') AS pages,
       (SELECT count(*) FROM visibility_prompts WHERE site_url=?1 AND active=1) AS prompts,
       (SELECT count(*) FROM visibility_answers WHERE site_url=?1) AS answers,
       (SELECT count(*) FROM visibility_answers WHERE site_url=?1 AND (review IS NULL OR classification IS NOT ?2)) AS unreviewed,
       (SELECT count(*) FROM site_changes WHERE site_url=?1) AS changes`,
  ).bind(site.site_url,await brandKey(brandList(site))).first<Readiness["coverage"]>())!;
}

const notes = {
  connect: "Configure the connection before checking provider access.",
  link: "No accessible mapping. Verify the property link and the provider grant.",
  collect: "No saved reports for this mapping. A collection tests provider access.",
  observed: "Check the last collection date before relying on saved evidence.",
};

async function integration(ctx: ToolCtx, site: Site, ns: Integration["provider"], results: Last[]): Promise<Integration> {
  const pack = PACKS.find(p => p.namespace === ns)!;
  const property = ns === "pagespeed" ? site.site_url : site.properties[ns] ?? null;
  const sources = (Object.keys(SOURCES) as Source[]).filter(s => SOURCES[s].provider === ns);
  const collected = results.filter(r => sources.includes(r.source) && r.captured);
  const configured = pack.availableWithoutSetup || await pack.credentialsPresent(ctx.env).catch(() => false);
  const state = !configured ? "connect" : !property ? "link" : collected.length ? "observed" : "collect";
  return { provider: ns, property, state, connection: pack.id, note: notes[state], sources,
    collected: collected.map(r => r.source), last_collection: Math.max(0, ...collected.map(r => r.captured!)) || null };
}

function tasks(view: Omit<Readiness, "next">) {
  const next: Readiness["next"] = [];
  const add = (task: string, page: string, method: string | null) => next.push({ task, page, method });
  const write = (method: string) => view.can_collect ? method : null;
  if (view.missing_context.length) add("Complete the customer brief and goal", "profile", write("sites.save_site"));
  if (view.integrations.some(i => i.state === "link")) add("Check available properties and grants", "profile", "sites.discover");
  if (view.integrations.some(i => i.state === "collect")) add("Collect the first provider reports", "reports", write("sites.refresh"));
  if (!view.coverage.pages) add("Add important pages and their internal links", "pages", write("sites.record_pages"));
  if (!view.coverage.prompts) add("Choose questions real customers ask", "visibility/questions", "sites.suggest_prompts");
  else if (!view.coverage.answers) add("Add the first observed answers", "visibility/answers", write("sites.record_answers"));
  if (view.coverage.unreviewed) add("Review outstanding answers", "visibility/answers?unreviewed=1", "sites.list_answers");
  if (!view.coverage.changes) add("Log the most recent deployment", "changes", write("sites.record_change"));
  return next;
}

async function readiness(ctx: ToolCtx, args: Args): Promise<Readiness> {
  return setupFor(ctx, await getSite(ctx, args));
}

export async function setupFor(ctx: ToolCtx, site: Site): Promise<Readiness> {
  const providers = ([...PROVIDERS, "pagespeed"] as const)
    .filter(ns => !ctx.grants || ctx.grants[ns]);
  const [results, counts] = await Promise.all([recent(ctx, site), coverage(ctx, site)]);
  const integrations = await Promise.all(providers.map(ns => integration(ctx, site, ns, results)));
  const fields = ["goal", "offering", "audience", "market"] as const;
  const view = { site_url: site.site_url, missing_context: fields.filter(k => !site.profile[k]), coverage: counts,
    can_link: ctx.scope === "write" && !ctx.grants && (!ctx.mode || ctx.mode === "direct"), can_collect: ctx.scope === "write", integrations };
  return { ...view, next: tasks(view) };
}

export const readinessTool = siteTool("readiness",
  "Check local setup, allowed connections, report coverage, customer brief gaps, inventory and next steps. Uses stored state only. Permissions and live ownership may change.",
  readiness);
