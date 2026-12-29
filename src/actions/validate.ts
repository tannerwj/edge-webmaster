import { operation, database, sha256Hex, fail } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import type { Args } from "../sites/store";
import { choice, listField, sitePage, textField } from "../sites/validate";
import { OpError } from "../util";
import { OPERATIONS, type Operation, type Proposal, type Target } from "./model";

function insideProperty(url: string, property: string) {
  if (property.startsWith("sc-domain:")) return true;
  const page = new URL(url);
  const base = new URL(property);
  const prefix = base.pathname.endsWith("/") ? base.pathname : base.pathname + "/";
  return page.origin === base.origin && (page.pathname === base.pathname || page.pathname.startsWith(prefix));
}

export function target(site: Site, args: Args): Target {
  const operation = choice(args.operation, Object.keys(OPERATIONS) as Operation[]);
  const { provider, sitemap } = OPERATIONS[operation];
  const property = site.properties[provider];
  if (!property) throw new OpError("A permitted, linked property is required for this action.");
  const urls = listField(args.urls, "URLs", sitemap ? 1 : 50, 2048).map(url => {
    const exact = sitePage(url, site.site_url);
    if (exact !== url || url.includes("#") || /[\s\\]/.test(url))
      throw new OpError("Use exact, fully encoded public URLs without fragments.");
    if (!insideProperty(exact, property))
      throw new OpError("The URL is outside the linked property prefix.");
    if (operation === "bing_submit_sitemap" && new URL(exact).search) throw new OpError("Use a Bing sitemap without a query.");
    return exact;
  }).sort();
  if (!urls.length) throw new OpError("Include the exact public URLs to submit.");
  return { site_url: site.site_url, site_revision: site.revision, property, provider, operation, urls };
}

export function proposal(site: Site, args: Args): Proposal {
  const allowed = ["site_url", "operation", "urls", "reason", "change_id", "external_id"];
  if (Object.keys(args).some(k => !allowed.includes(k)))
    throw new OpError("Use only the proposal fields. The workspace selects the provider and property.");
  const reason = textField(args.reason, "Reason", 800, true);
  if (/[\u202a-\u202e\u2066-\u2069]/.test(reason)) throw new OpError("Remove directional formatting from the reason.");
  const change_id = textField(args.change_id, "Change ID", 80) || null;
  const external_id = textField(args.external_id, "External ID", 180, true);
  if (!/^[a-zA-Z0-9._:/@+-]+$/.test(external_id)) throw new OpError("Use a stable ID without spaces, for example deploy-123:bing.");
  return { ...target(site, args), reason, change_id, external_id };
}

export const checkChange = operation(function* (ctx: ToolCtx, p: Proposal) {
  if (!p.change_id) return;
  const row = yield* database(() => ctx.env.DB.prepare("SELECT urls FROM site_changes WHERE id=?1 AND site_url=?2")
    .bind(p.change_id, p.site_url).first<{ urls: string }>());
  if (!row) return yield* fail("Choose a change recorded for this website.");
  const urls = new Set<string>(JSON.parse(row.urls));
  if (p.urls.some(url => !urls.has(url))) return yield* fail("Every proposed URL must be listed on that change.");
});

export function targetHash(p: Target) {
  return sha256Hex(JSON.stringify([p.site_url, p.operation, p.property, p.urls]));
}

export const digest = operation(function* (p: Proposal, actor: string, credential: string) {
  return yield* sha256Hex(JSON.stringify([yield* targetHash(p), p.site_revision, p.change_id, p.external_id, p.reason, actor, credential]));
});

export function providerInputs({ operation, property, urls }: Target) {
  return OPERATIONS[operation].sitemap ? { site_url: property, sitemap_url: urls[0]! } : { site_url: property, urls };
}
