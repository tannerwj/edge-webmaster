import * as Effect from "effect/Effect";
import { operation, database, fail, type Steps } from "../effects/program";
import { withGoogleSession } from "../google";
import { obj, type ToolCtx, type ToolDef } from "../registry";
import type { Discovery } from "./discovery-model";
import { listing } from "./listings";
import { matchSites } from "./matching";
import { PROVIDERS } from "./model";
import type { Args } from "./store";
import { choice, integer, listField, textField } from "./validate";

function grantProviders(ctx: ToolCtx) {
  return PROVIDERS.filter(name => !ctx.grants || ctx.grants[name] || ctx.onboarding?.[name as keyof typeof ctx.onboarding] ||
    [...ctx.websiteAccess?.values() ?? []].some(p => p.grants[name]));
}

function pinnedMatches(site: string, pins: Record<string,string[]>, providers: typeof PROVIDERS[number][]) {
  const listings = providers.flatMap(provider => (pins[provider] ?? []).map(property => ({
    provider, property, stream: provider === "ga4" ? site : undefined, evidence: "Assigned website link",
  })));
  return matchSites(listings, [site]).get(site)!;
}

const discover = operation(function* (ctx: ToolCtx, args: Args): Steps<Discovery> {
  if (ctx.grants && !ctx.grants.sites) return yield* fail("This agent does not have access to Sites.");
  const available = grantProviders(ctx);
  const providers = args.providers === undefined ? available :
    listField(args.providers, "providers", PROVIDERS.length).map(name => choice(name, available));
  const page = integer(args.cloudflare_page ?? 1, 1, 10000, "Cloudflare page");
  const offset = integer(args.ga4_offset ?? 0, 0, 1000000, "GA4 property offset");
  const limit = integer(args.limit ?? 50, 1, 100, "Limit");
  const after = textField(args.after, "After", 270);
  const reports = yield* withGoogleSession(ctx.env,
    Effect.forEach(providers, ns => listing(ctx, ns, page, offset), { concurrency: 4 }));
  const matches = matchSites(reports.flatMap(r => r.listings), ctx.grants?.sites);
  for (const [site, { grants: pins }] of ctx.websiteAccess ?? []) matches.set(site, pinnedMatches(site, pins, providers));
  const keys = [...matches.keys()].filter(root => root > after).sort();
  const roots = keys.slice(0, limit);
  const { results } = yield* database(() => ctx.env.DB.prepare(
    "SELECT site_url FROM sites WHERE site_url IN (SELECT value FROM json_each(?1))",
  ).bind(JSON.stringify(roots)).all<{ site_url: string }>());
  const saved = new Set(results.map(row => row.site_url));
  return {
    candidates: roots.map(site_url => ({ site_url, saved: saved.has(site_url), matches: matches.get(site_url)! })),
    sources: reports.map(r => r.info), next: keys.length > limit ? roots.at(-1)! : null,
    ga4_next: reports.find(r => r.info.provider === "ga4")?.next ?? null,
    cloudflare_next: reports.find(r => r.info.provider === "cloudflare")?.next ?? null,
    can_link: ctx.scope === "write" && !ctx.grants && (!ctx.mode || ctx.mode === "direct"),
  };
});

const int = { type: "integer" };
export const discoveryTool: ToolDef = {
  name: "sites_discover", namespace: "sites", write: false, handler: discover,
  description: "Find candidate HTTPS sites from existing provider lists and up to 10 GA4 web stream lookups. Costs provider read quota. Scoped grants avoid account-wide discovery. Review matches before saving. Use next as after, ga4_next as ga4_offset and cloudflare_next as cloudflare_page.",
  inputSchema: obj({ providers: { type: "array", items: { type: "string", enum: PROVIDERS } },
    after: { type: "string" }, limit: int, ga4_offset: int, cloudflare_page: int }),
};
