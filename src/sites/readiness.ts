import * as Effect from "effect/Effect";
import { permittedSubmissions } from "../actions/model";
import { withGoogleSession } from "../google";
import { operation, database, type Steps } from "../effects/program";
import { brandKey, brandList } from "../visibility/brands";
import { PACKS } from "../packs";
import { guidance, otherConnections } from "../provisioning/guidance";
import { checkDns } from "../provisioning/dns";
import { progress } from "../provisioning/state";
import type { ToolCtx } from "../registry";
import { SOURCES, type Source } from "../signals/model";
import { permitted } from "../signals/store";
import { siteTool } from "./definition";
import type { Integration, Readiness } from "./discovery-model";
import { PROVIDERS, type Site } from "./model";
import { getSite, type Args } from "./store";

interface Last { source: Source; captured: number | null }
const recent = operation(function* (ctx: ToolCtx, site: Site) {
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT a.key AS source,(SELECT captured_at FROM site_reports r WHERE r.site_url=?1 AND r.source=a.key
       AND r.property=a.value ORDER BY day DESC LIMIT 1) AS captured FROM json_each(?2) a`,
  ).bind(site.site_url, JSON.stringify(permitted(ctx, site))).all<Last>());
  return results;
});

const coverage = operation(function* (ctx: ToolCtx, site: Site) {
  const classification = yield* brandKey(brandList(site));
  return (yield* database(() => ctx.env.DB.prepare(
    `SELECT (SELECT count(*) FROM site_pages WHERE site_url=?1 AND expectation!='gone') AS pages,
       (SELECT count(*) FROM visibility_prompts WHERE site_url=?1 AND active=1) AS prompts,
       (SELECT count(*) FROM visibility_answers WHERE site_url=?1) AS answers,
       (SELECT count(*) FROM visibility_answers WHERE site_url=?1 AND (review IS NULL OR classification IS NOT ?2)) AS unreviewed,
       (SELECT count(*) FROM site_changes WHERE site_url=?1) AS changes`,
  ).bind(site.site_url,classification).first<Readiness["coverage"]>()))!;
});

const notes = {
  connect: "Configure the connection before checking provider access.",
  link: "No accessible mapping. Verify the property link and the provider grant.",
  collect: "No saved reports for this mapping. A collection tests provider access.",
  observed: "Check the last collection date before relying on saved evidence.",
};

const integration = operation(function* (ctx: ToolCtx, site: Site, ns: Integration["provider"], results: Last[]): Steps<Integration> {
  const pack = PACKS.find(p => p.namespace === ns)!;
  const property = ns === "pagespeed" ? site.site_url : site.properties[ns] ?? null;
  const sources = (Object.keys(SOURCES) as Source[]).filter(s => SOURCES[s].provider === ns);
  const collected = results.filter(r => sources.includes(r.source) && r.captured);
  const configured = ns === "indexnow" || ns === "clarity" ? yield* database(() => ctx.env.DB.prepare(ns === "indexnow"
    ? "SELECT 1 FROM settings WHERE key='cred:indexnow:' || ?1" : "SELECT 1 FROM site_clarity WHERE site_url=?1")
    .bind(site.site_url).first()) : pack.availableWithoutSetup || (yield* Effect.orElseSucceed(pack.credentialsPresent(ctx.env), () => false));
  const state = !configured ? "connect" : !property ? "link" : collected.length ? "observed" : "collect";
  return { provider: ns, property, state, connection: pack.id, note: notes[state], sources,
    collected: collected.map(r => r.source), last_collection: Math.max(0, ...collected.map(r => r.captured!)) || null };
});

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

const readiness = operation(function* (ctx: ToolCtx, args: Args): Steps<Readiness> {
  const view = yield* setupFor(ctx, yield* getSite(ctx, args));
  const setup = view.integrations.find(i => i.provider === "gsc")?.setup;
  if (setup?.dns) {
    if (args.check_dns === true) yield* checkDns(ctx, view.site_url, setup);
    else setup.instructions = "Cloudflare access is unchecked. Call sites.readiness with check_dns=true to test zone and record visibility. " + setup.instructions;
  }
  return view;
});

export const setupFor = operation(function* (ctx: ToolCtx, site: Site): Steps<Readiness> {
  const providers = ([...PROVIDERS, "pagespeed"] as const)
    .filter(ns => !ctx.grants || ctx.grants[ns] || (ctx.onboarding && Object.hasOwn(ctx.onboarding, ns)));
  const [results, counts] = yield* Effect.all([recent(ctx, site), coverage(ctx, site)], { concurrency: 4 });
  const integrations = yield* withGoogleSession(ctx.env,
    Effect.forEach(providers, ns => integration(ctx, site, ns, results), { concurrency: 4 }));
  const rows = ctx.onboarding ? yield* progress(ctx.env, ctx.tokenId, site.site_url) : [];
  for (const item of integrations) item.setup = guidance(ctx, site.site_url, item, rows);
  const fields = ["goal", "offering", "audience", "market"] as const;
  const setup_grants = Object.keys(ctx.onboarding ?? {});
  const view = { site_url: site.site_url,
    can_submit: ctx.mode === "site" && ctx.scope === "write" ? permittedSubmissions(ctx.submissions, site.properties) : [],
    scope_note: ctx.grants ? "Integrations show only this grant's report and setup permissions. Reconnecting can hide links without removing them. Check owner_setup for providers outside this grant." : undefined,
    setup_grants, can_setup: setup_grants.filter(ns => !rows.some(r => r.provider === ns && ["retired","linked","uncertain"].includes(r.state))),
    missing_context: fields.filter(k => !site.profile[k]), coverage: counts,
    can_link: ctx.scope === "write" && !ctx.grants && (!ctx.mode || ctx.mode === "direct"), can_collect: ctx.scope === "write", integrations };
  return { ...view, owner_setup: ctx.mode === "site" ? otherConnections(integrations) : undefined, next: tasks(view) };
});

export const readinessTool = siteTool("readiness",
  "Read next steps. setup_grants lists permissions. can_setup excludes completed or retired setups. can_link covers manual remapping. can_submit permits immediate sites.submit_action. Otherwise use sites.propose_action. Local unless check_dns=true for approved Google TXT setup.",
  readiness, { check_dns: { type: "boolean", description: "Check exact Cloudflare zone and TXT read access. Never writes DNS or returns records. Cannot confirm DNS Write." } });
