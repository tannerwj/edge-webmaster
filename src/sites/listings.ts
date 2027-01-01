import { withGoogleReads } from "../google";
import * as Effect from "effect/Effect";
import { operation, program, fail, type Steps } from "../effects/program";
import { PACKS } from "../packs";
import type { ToolCtx } from "../registry";
import { isRecord, str } from "../util";
import type { DiscoverySource } from "./discovery-model";
import type { Listing } from "./matching";
import type { Provider } from "./model";

interface Records {
  listings: Listing[];
  message?: string;
  next?: number | null;
}
export interface Listed extends Records { info: DiscoverySource }

const read = operation(function* (ctx: ToolCtx, name: string, args: Record<string, unknown> = {}) {
  const def = PACKS.flatMap(p => p.tools).find(t => t.name === name && !t.write);
  if (!def) return yield* fail("Missing provider method");
  return yield* def.handler(ctx, args);
});

function array(value: unknown) {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function searchConsole(data: unknown): Records {
  const sites = array(isRecord(data) && data.siteEntry);
  return { listings: sites.map(row => {
    const permission = str(row.permissionLevel);
    const known = ["siteOwner", "siteFullUser", "siteRestrictedUser"].includes(permission);
    return { provider: "gsc", property: str(row.siteUrl), uncertain: !known, evidence: known ? permission : "Check verification" };
  }) };
}

function bing(data: unknown): Records {
  return { listings: array(data).map(row => ({
    provider: "bing", property: str(row.Url), uncertain: row.IsVerified !== true,
    evidence: row.IsVerified === true ? "Verified property" : "Listed property · confirm verification",
  })) };
}

const zones = operation(function* (ctx: ToolCtx, page: number): Steps<Records> {
  const data = yield* read(ctx, "cloudflare_list_zones", { page });
  if (!isRecord(data)) return yield* fail("Missing zone list");
  const next = typeof data.next_page === "number" ? data.next_page : null;
  return { listings: array(data.zones).map(row => ({
    provider: "cloudflare", property: str(row.site_url), evidence: row.status === "active" ? "Active zone" : "Check zone status",
    uncertain: row.status !== "active",
  })), next, message: next ? "More zones are available." : "" };
});

const streams = operation(function* (ctx: ToolCtx, property: string) {
  const data = yield* Effect.orElseSucceed(read(ctx, "ga4_list_web_streams", { property_id: property }), () => null);
  if (!isRecord(data)) return null;
  return array(data.streams).map(row => ({
    provider: "ga4" as const, property, evidence: "Web stream default URL", stream: str(row.default_uri),
  }));
});

const analytics = operation(function* (ctx: ToolCtx, offset: number): Steps<Records> {
  const data = yield* read(ctx, "ga4_list_properties");
  if (!isRecord(data)) return yield* fail("Missing properties");
  const all = array(data.accountSummaries).flatMap(acct => array(acct.propertySummaries));
  const ids = [...new Set(all.map(p => str(p.property).replace(/^properties\//, "")).filter(id => /^\d+$/.test(id)))].sort();
  const page = ids.slice(offset, offset + 10);
  const groups = yield* Effect.forEach(page, id => streams(ctx, id), { concurrency: 3 });
  const listings = groups.flatMap(rows => rows ?? []);
  const notes: string[] = [];
  if (groups.includes(null)) notes.push("Some web streams could not be checked.");
  const next = ids.length > offset + 10 ? offset + 10 : null;
  if (next) notes.push("More properties are available.");
  if (data.nextPageToken) notes.push("Only the first 200 accounts were scanned.");
  return { listings, next, message: notes.join(" ") };
});

const fetchRecords = operation(function* (ctx: ToolCtx, provider: Provider, page: number, offset: number): Steps<Records> {
  switch (provider) {
    case "gsc": return searchConsole(yield* read(ctx, "gsc_list_sites"));
    case "bing": return bing(yield* read(ctx, "bing_list_sites"));
    case "cloudflare": return yield* zones(ctx, page);
    case "ga4": return yield* withGoogleReads(ctx.env, analytics(ctx, offset));
    case "clarity":
    case "indexnow": {
      const health = yield* PACKS.find(p => p.namespace === provider)!.health(ctx.env);
      return { listings: (health.items ?? []).map(property => ({ provider, property, evidence: provider === "clarity" ? "Local project mapping" : "Verified at setup" })) };
    }
  }
});

export const listing = operation(function* (ctx: ToolCtx, provider: Provider, page: number, offset: number): Steps<Listed> {
  const local = ctx.grants?.[provider] ?? [];
  const info = (status: DiscoverySource["status"], message: string) => ({ provider, status, message });
  if (ctx.onboarding && Object.hasOwn(ctx.onboarding, provider)) {
    const listings = local.map(property => ({ provider, property, evidence: "Linked through this grant",
      stream: provider === "ga4" ? ctx.grants?.sites?.[0] : undefined }));
    return { listings, info: info("scoped", "Only setup completed by this grant is shown. Check sites.readiness for next steps.") };
  }
  if (ctx.grants && (!ctx.grants[provider] || local.length || ctx.grants.sites?.length)) {
    const listings = provider === "ga4" ? [] : local.map(property => ({ provider, property, evidence: "Grant only", uncertain: true }));
    return { listings, info: info("scoped", "Only explicit grants were considered. Confirm property links with an administrator.") };
  }
  return yield* Effect.orElseSucceed(program(function* () {
    const pack = PACKS.find(p => p.namespace === provider)!;
    if (!(yield* pack.credentialsPresent(ctx.env))) return { listings: [], info: info("unconfigured", "Connect this service first.") };
    const result = yield* fetchRecords(ctx, provider, page, offset);
    return { ...result, info: info(result.message ? "partial" : "listed", result.message || "Checked existing properties.") };
  }), () => ({ listings: [], info: info("unavailable", "Could not list properties. Check the connection and provider permissions.") }));
});
