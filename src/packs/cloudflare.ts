import { providerJson, request } from "../effects/http";
import * as Effect from "effect/Effect";
import { operation, fail, program, type Steps } from "../effects/program";
import { trafficQuery, trafficFields, selectTraffic, siteInZone, type Selection } from "../traffic/request";
import { httpReport } from "../traffic/summary";
import { crawlerRuleTools } from "./cloudflare-rules";
import { getCredential } from "../creds";
import { obj, type ConnectorPack, type Env, type ToolDef } from "../registry";
import { isRecord, OpError, str } from "../util";

const API = "https://api.cloudflare.com/client/v4";
const DASHBOARD = "https://dash.cloudflare.com/";
const SITE = { type: "string", description: "Canonical zone origin from cloudflare.list_zones, e.g. https://example.com/" };

interface Zone {
  id: string;
  name: string;
  status: string;
}

export const cloudflareCall = operation(function* (env: Env, path: string, method: string = "GET", body?: unknown, allowMissing: boolean = false): Steps<Record<string, unknown>> {
  const cred = yield* getCredential<{ api_key: string }>(env, "cloudflare");
  if (!cred?.api_key) return yield* fail("Cloudflare is not connected. Save a zone-scoped API token in Connections.");
  return yield* Effect.mapError(request(API + path, {
    method,
    headers: { authorization: `Bearer ${cred.api_key}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  }, res => program(function* (): Steps<Record<string, unknown>> {
    if (res.status === 404 && allowMissing) return { result: null };
    const data = yield* Effect.orElseSucceed(providerJson(res, "Cloudflare"), () => null);
    if (!res.ok || !isRecord(data) || data.success === false || (Array.isArray(data.errors) && data.errors.length)) {
      const errors = isRecord(data) && Array.isArray(data.errors) ? data.errors : [];
      const codes = errors.map(e => isRecord(e) && typeof e.code === "number" ? e.code : null).filter(Boolean);
      return yield* fail(`Cloudflare request failed (HTTP ${res.status}${codes.length ? `, codes ${codes.join(", ")}` : ""}). Check token permissions, zone plan and report range.`);
    }
    return data;
  })), error => error instanceof OpError ? error : new OpError("Could not reach Cloudflare. Try again."));
});

const zones = operation(function* (env: Env, page: number = 1, name?: string) {
  const params = new URLSearchParams({ page: String(page), per_page: "50" });
  if (name) params.set("name", name);
  const data = yield* cloudflareCall(env, "/zones?" + params);
  if (!Array.isArray(data.result)) return yield* fail("Cloudflare did not return a zone list.");
  const items = (data.result as Zone[]).map(z => ({
    zone_id: z.id, site_url: `https://${z.name}/`, status: z.status,
  }));
  const info = data.result_info;
  const more = isRecord(info) && typeof info.total_pages === "number" && info.total_pages > page;
  return { zones: items, next_page: more ? page + 1 : null };
});

export const cloudflareZoneId = operation(function* (env: Env, site: unknown) {
  const url = URL.parse(str(site));
  if (!url || url.href !== site || url.href !== `https://${url.hostname}/` || !url.hostname.includes(".")) {
    return yield* fail("Use the exact HTTPS zone origin returned by cloudflare.list_zones.");
  }
  const result = yield* zones(env, 1, url.hostname);
  const matches = result.zones.filter(z => z.site_url === site);
  const id = matches[0]?.zone_id;
  if (matches.length !== 1 || !id || !/^[a-f0-9]{32}$/i.test(id)) return yield* fail("The token must expose exactly one Cloudflare zone with this name.");
  return id;
});

const values = (...options: string[]) => ({ type: "string", enum: options });
const block = values("disabled", "block", "only_on_ad_pages");
const toggle = { type: "boolean" };
const controls = {
  ai_bots_protection: block,
  ai_search: block,
  ai_training: values(...block.enum, "disallow"),
  ai_user: block,
  bot_preference_sync_enabled: toggle,
  is_robots_txt_managed: toggle,
  cf_robots_variant: values("off", "policy_only"),
  crawler_protection: values("enabled", "disabled"),
};

function controlChanges(args: Record<string, unknown>) {
  const updates: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(controls)) {
    if (!Object.hasOwn(args, key)) continue;
    const value = args[key];
    const valid = "enum" in schema ? schema.enum.includes(str(value)) : typeof value === "boolean";
    if (!valid) throw new OpError(`Invalid value for ${key}.`);
    updates[key] = value;
  }
  if (!Object.keys(updates).length) throw new OpError("Specify at least one AI crawl control to update.");
  return updates;
}

function effectiveControls(data: unknown) {
  if (!isRecord(data)) throw new OpError("Cloudflare did not return the Bot Management settings.");
  return Object.fromEntries(Object.entries(data).filter(([key]) => Object.hasOwn(controls, key)));
}

const reports = {
  activity: "datetimeHour userAgent clientRequestHTTPHost edgeResponseStatus",
  crawlers: "userAgent clientRequestHTTPHost edgeResponseStatus",
  paths: "clientRequestHTTPHost clientRequestPath edgeResponseStatus",
  crawler_paths: "userAgent clientRequestHTTPHost clientRequestPath edgeResponseStatus",
  transfers: "userAgent clientRequestHTTPHost",
  referrals: "datetimeHour clientRefererHost",
};
const text = { type: "string" };

function reportOptions(args: Record<string, unknown>) {
  const report = str(args.report) || "activity";
  if (!Object.hasOwn(reports, report)) throw new OpError("Choose activity, crawlers, paths, crawler_paths, transfers or referrals.");
  const days = args.days ?? 1;
  if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 30) throw new OpError("Days must be an integer from 1 to 30.");
  const ids = args.detection_ids;
  if (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 30 ||
      ids.some(id => !Number.isInteger(id) || id <= 0 || id > 2147483647))) throw new OpError("Enter 1–30 positive bot detection IDs.");
  const agent = str(args.user_agent) || "GPTBot";
  if (!/^[a-z0-9 /.-]{1,80}$/i.test(agent)) throw new OpError("Enter a literal user-agent substring of up to 80 characters.");
  const host = str(args.hostname).toLowerCase();
  if (host && !/^[a-z0-9.-]{1,253}$/.test(host)) throw new OpError("Use a hostname without a path.");
  return { report: report as keyof typeof reports, days, host, ids: ids as number[] | undefined, agent };
}

const crawlReport = operation(function* (env: Env, args: Record<string, unknown>) {
  const { report, days, ids, agent, host } = reportOptions(args);
  const zone = yield* cloudflareZoneId(env, args.site_url);
  const end = new Date();
  const start = new Date(end.getTime() - days * 86400000);
  const bots = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "Claude-User", "PerplexityBot", "Perplexity-User", "GoogleOther", "Amazonbot", "Bytespider"];
  const grouped = report === "crawlers" || report === "crawler_paths";
  const group = "OR: [" + bots.map(bot => `{userAgent_like: "%${bot}%"}`).join(",") + "]";
  const filter = report === "referrals"
    ? 'OR: [{clientRefererHost: "chatgpt.com"}, {clientRefererHost_like: "%.chatgpt.com"}, {clientRefererHost: "perplexity.ai"}, {clientRefererHost_like: "%.perplexity.ai"}]'
    : grouped ? group
    : ids ? `botDetectionIds_hasany: [${ids.join(",")}]` : `userAgent_like: ${JSON.stringify("%" + agent + "%")}`;
  const dimensions = ids && report !== "referrals" && !grouped ? reports[report] + " botDetectionIds" : reports[report];
  const order = report === "transfers" ? "sum_edgeResponseBytes_DESC" : "count_DESC";
  const query = `{ viewer { zones(filter: {zoneTag: "${zone}"}) { httpRequestsAdaptiveGroups(
    filter: {datetime_geq: "${start.toISOString()}", datetime_leq: "${end.toISOString()}", requestSource: "eyeball", ${host ? "clientRequestHTTPHost:" + JSON.stringify(host) + "," : ""} ${filter}}
    limit: 100, orderBy: [${order}]) {
      count dimensions { ${dimensions} } sum { edgeResponseBytes }
    } } } }`;
  const data = yield* cloudflareCall(env, "/graphql", "POST", { query });
  const viewer = isRecord(data.data) ? data.data.viewer : null;
  const result = isRecord(viewer) && Array.isArray(viewer.zones) ? viewer.zones[0] : null;
  if (!isRecord(result) || !Array.isArray(result.httpRequestsAdaptiveGroups)) return yield* fail("Cloudflare did not return analytics for this zone.");
  return {
    start: start.toISOString(), end: end.toISOString(), limit: 100,
    attribution: report === "referrals" ? "ChatGPT and Perplexity referrers" : grouped ? "Reported user-agent matches " + bots.join(", ") : ids ? "Cloudflare detection IDs" : `Reported user-agent contains ${agent}`,
    rows: result.httpRequestsAdaptiveGroups,
  };
});

export const requestTraffic = operation(function* (env: Env, zoneSite: string, selection: Selection) {
  const zone = yield* cloudflareZoneId(env, zoneSite);
  const data = yield* cloudflareCall(env, "/graphql", "POST", trafficQuery(zone, selection));
  const viewer = isRecord(data.data) ? data.data.viewer : null;
  if (!isRecord(viewer) || !Array.isArray(viewer.zones) || viewer.zones.length !== 1)
    return yield* fail("Cloudflare did not return HTTP analytics for this zone. Check zone analytics permissions and plan limits.");
  return httpReport(viewer.zones[0], selection);
});

export const cloudflareZoneTool = (method: string, description: string, handler: ToolDef["handler"], fields = {}, write = false, required = ["site_url"]): ToolDef => ({
  name: `cloudflare_${method}`, namespace: "cloudflare", description, write, destructive: write,
  inputSchema: obj({ site_url: SITE, ...fields }, required), handler,
});

export const cloudflarePack: ConnectorPack = {
  id: "cloudflare-ai-crawl",
  name: "Cloudflare AI Crawl Control",
  namespace: "cloudflare",
  authType: "api-key",
  blurb: "Investigate HTTP errors, compare traffic and see AI crawler requests. Manage crawler policies and per-crawler blocks.",
  provider: "Cloudflare",
  connectionId: "cloudflare",
  setupKind: "api-key",
  authLabel: "Zone-scoped API token",
  access: "Read + write actions",
  examples: ["Find paths requested by AI crawlers", "See ChatGPT and Perplexity referrals on supported plans", "Manage Cloudflare robots.txt and AI bot policies"],
  recommendation: "Works with sites proxied through Cloudflare.",
  setupFields: [{ key: "api_key", label: "Cloudflare API token", type: "password" }],
  credentialsPresent: operation(function* (env) {
    return Boolean((yield* getCredential<{ api_key: string }>(env, "cloudflare"))?.api_key);
  }),
  health: operation(function* (env) {
    const result = yield* zones(env);
    const items = result.zones.map(z => z.site_url);
    if (!items.length) return { ok: false, detail: "This token cannot see any Cloudflare zones." };
    yield* cloudflareCall(env, `/zones/${yield* cloudflareZoneId(env, items[0])}/bot_management`);
    const detail = result.next_page ? "Zone discovery and Bot Management read succeeded. More zones are available via MCP." :
      "Zone discovery and Bot Management read succeeded.";
    return { ok: true, detail, items };
  }),
  tools: [
    {
      name: "cloudflare_list_zones", namespace: "cloudflare", write: false,
      description: "List zones permitted by the saved API token. Use the exact site_url for reports and settings.",
      inputSchema: obj({ page: { type: "integer", minimum: 1 } }),
      handler: operation(function* ({ env }, args) {
        const page = args.page ?? 1;
        if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1) return yield* fail("Page must be a positive integer.");
        return yield* zones(env, page);
      }),
    },
    cloudflareZoneTool("get_http_report", "Read Cloudflare HTTP analytics for one exact hostname in the zone. Compare complete adjacent windows, status codes, cache outcomes and hourly errors. Includes bots and both HTTP and HTTPS.",
      operation(function* ({ env }, args) {
        const zone = str(args.site_url);
        const site = siteInZone(zone, args.hostname);
        const selection = selectTraffic(site, args);
        return { site_url: site, path: selection.page || null, ...yield* requestTraffic(env, zone, selection) };
      }), { hostname: text, ...trafficFields }, false, ["site_url", "hostname"]),
    cloudflareZoneTool("get_ai_crawl_report", "Report AI crawler activity, multiple crawlers, paths, data transfer or ChatGPT and Perplexity referrals. Defaults to the last day and GPTBot. User-agent strings are self-reported; detection IDs and referrer analytics require eligible plans.",
      ({ env }, args) => crawlReport(env, args), {
        report: values(...Object.keys(reports)), days: { type: "integer", minimum: 1, maximum: 30 },
        hostname: text, user_agent: text, detection_ids: { type: "array", items: { type: "integer" } },
      }),
    cloudflareZoneTool("get_ai_crawl_settings", "Read zone-wide AI crawler settings and where to manage individual crawlers.",
      operation(function* ({ env }, args) {
        const data = yield* cloudflareCall(env, `/zones/${yield* cloudflareZoneId(env, args.site_url)}/bot_management`);
        return { settings: effectiveControls(data.result), individual_crawlers: DASHBOARD };
      })),
    cloudflareZoneTool("update_ai_crawl_settings", "Update the specified zone-wide crawler controls. Read current settings first. Changes may affect search, training and assistant access for the whole zone.",
      operation(function* ({ env }, args) {
        const changes = controlChanges(args);
        const data = yield* cloudflareCall(env, `/zones/${yield* cloudflareZoneId(env, args.site_url)}/bot_management`, "PUT", changes);
        return effectiveControls(data.result);
      }), controls, true),
    ...crawlerRuleTools(cloudflareZoneTool, cloudflareZoneId, cloudflareCall),
  ],
};
