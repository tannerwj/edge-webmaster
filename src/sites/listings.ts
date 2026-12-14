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

async function read(ctx: ToolCtx, name: string, args = {}) {
  const def = PACKS.flatMap(p => p.tools).find(t => t.name === name && !t.write);
  if (!def) throw new Error("Missing provider method");
  return await def.handler(ctx, args);
}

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

async function zones(ctx: ToolCtx, page: number): Promise<Records> {
  const data = await read(ctx, "cloudflare_list_zones", { page });
  if (!isRecord(data)) throw new Error("Missing zone list");
  const next = typeof data.next_page === "number" ? data.next_page : null;
  return { listings: array(data.zones).map(row => ({
    provider: "cloudflare", property: str(row.site_url), evidence: row.status === "active" ? "Active zone" : "Check zone status",
    uncertain: row.status !== "active",
  })), next, message: next ? "More zones are available." : "" };
}

async function streams(ctx: ToolCtx, property: string) {
  try {
    const data = await read(ctx, "ga4_list_web_streams", { property_id: property });
    if (!isRecord(data)) return null;
    return array(data.streams).map(row => ({
      provider: "ga4" as const, property, evidence: "Web stream default URL", stream: str(row.default_uri),
    }));
  } catch { return null; }
}

async function analytics(ctx: ToolCtx, offset: number): Promise<Records> {
  const data = await read(ctx, "ga4_list_properties");
  if (!isRecord(data)) throw new Error("Missing properties");
  const all = array(data.accountSummaries).flatMap(acct => array(acct.propertySummaries));
  const ids = [...new Set(all.map(p => str(p.property).replace(/^properties\//, "")).filter(id => /^\d+$/.test(id)))].sort();
  const page = ids.slice(offset, offset + 10);
  const listings: Listing[] = [];
  const notes: string[] = [];
  for (let i = 0; i < page.length; i += 3) {
    const group = await Promise.all(page.slice(i, i + 3).map(id => streams(ctx, id)));
    for (const rows of group) {
      if (rows) listings.push(...rows);
      else notes.push("Some web streams could not be checked.");
    }
  }
  const next = ids.length > offset + 10 ? offset + 10 : null;
  if (next) notes.push("More properties are available.");
  if (data.nextPageToken) notes.push("Only the first 200 accounts were scanned.");
  return { listings, next, message: [...new Set(notes)].join(" ") };
}

async function fetchRecords(ctx: ToolCtx, provider: Provider, page: number, offset: number): Promise<Records> {
  switch (provider) {
    case "gsc": return searchConsole(await read(ctx, "gsc_list_sites"));
    case "bing": return bing(await read(ctx, "bing_list_sites"));
    case "cloudflare": return zones(ctx, page);
    case "ga4": return analytics(ctx, offset);
    case "clarity":
    case "indexnow": {
      const health = await PACKS.find(p => p.namespace === provider)!.health(ctx.env);
      return { listings: (health.items ?? []).map(property => ({ provider, property, evidence: provider === "clarity" ? "Local project mapping" : "Verified at setup" })) };
    }
  }
}

export async function listing(ctx: ToolCtx, provider: Provider, page: number, offset: number): Promise<Listed> {
  const local = ctx.grants?.[provider] ?? [];
  const info = (status: DiscoverySource["status"], message: string) => ({ provider, status, message });
  if (ctx.grants && (!ctx.grants[provider] || local.length || ctx.grants.sites?.length)) {
    const listings = provider === "ga4" ? [] : local.map(property => ({ provider, property, evidence: "Grant only", uncertain: true }));
    return { listings, info: info("scoped", "Only explicit grants were considered. Confirm property links with an administrator.") };
  }
  try {
    const pack = PACKS.find(p => p.namespace === provider)!;
    if (!(await pack.credentialsPresent(ctx.env))) return { listings: [], info: info("unconfigured", "Connect this service first.") };
    const result = await fetchRecords(ctx, provider, page, offset);
    return { ...result, info: info(result.message ? "partial" : "listed", result.message || "Checked existing properties.") };
  } catch {
    return { listings: [], info: info("unavailable", "Could not list properties. Check the connection and provider permissions.") };
  }
}
