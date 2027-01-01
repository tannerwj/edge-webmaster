import { operation, fail } from "../effects/program";
import { acquisitionTool } from "../signals/acquisition";
import { googleConfigured, googleFetch, googleReport } from "../google";
import { obj, type ConnectorPack } from "../registry";
import { clampInt, isRecord, OpError, str, strList } from "../util";

const DATA = "https://analyticsdata.googleapis.com/v1beta";
const ADMIN = "https://analyticsadmin.googleapis.com/v1beta";

function propertyPath(args: Record<string, unknown>): string {
  const id = str(args.property_id).replace(/^properties\//, "");
  if (!/^\d+$/.test(id)) throw new OpError("property_id is required (numeric GA4 property id).");
  return `properties/${id}`;
}

const runReport = operation(function* (ctx: { env: Parameters<typeof googleFetch>[0] }, args: Record<string, unknown>, realtime: boolean = false) {
  const body: Record<string, unknown> = {
    dimensions: strList(args.dimensions).map((name) => ({ name })),
    metrics: strList(args.metrics).map((name) => ({ name })),
    limit: String(clampInt(args.limit, 1, 10000, 100)),
  };
  if (!realtime) {
    body.dateRanges = [
      {
        startDate: str(args.start_date) || "28daysAgo",
        endDate: str(args.end_date) || "today",
      },
    ];
  }
  const verb = realtime ? "runRealtimeReport" : "runReport";
  return yield* googleReport(ctx.env, DATA + "/" + propertyPath(args) + ":" + verb, body);
});

const matchingResources = operation(function* (env: Parameters<typeof googleFetch>[0], endpoint: string, field: string, matches: (item: Record<string, unknown>) => boolean) {
  const found: Record<string, unknown>[] = [];
  let pageToken = "";
  do {
    const url = new URL(endpoint);
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const data = yield* googleFetch(env, url.href);
    const rows = data[field];
    if (rows !== undefined && !Array.isArray(rows)) return yield* fail("GA4 returned an unreadable resource list.");
    if (Array.isArray(rows)) found.push(...rows.filter(isRecord).filter(matches));
    pageToken = str(data.nextPageToken);
  } while (pageToken);
  if (found.length > 1) return yield* fail("Several matching resources exist. Select the intended resource by its ID.");
  return found[0];
});

export const planProperty = operation(function* (env: Parameters<typeof googleFetch>[0], args: Record<string, unknown>) {
  const account = str(args.account_id).replace(/^accounts\//, "");
  const displayName = str(args.display_name).trim();
  const timeZone = str(args.time_zone).trim();
  const currencyCode = str(args.currency_code).trim().toUpperCase();
  if (!/^\d+$/.test(account) || !displayName || !timeZone || !/^[A-Z]{3}$/.test(currencyCode)) {
    return yield* fail("Provide a numeric account ID, property name, IANA time zone and three-letter currency code.");
  }
  const endpoint = ADMIN + "/properties";
  const parent = "accounts/" + account;
  const existing = yield* matchingResources(env, endpoint + "?" + new URLSearchParams({ filter: "parent:" + parent }), "properties", row => row.displayName === displayName);
  if (existing && (existing.timeZone !== timeZone || existing.currencyCode !== currencyCode))
    return yield* fail("A property with that name has different settings. Choose a different name or use the existing property ID.");
  const create = () => googleFetch(env, endpoint, { method: "POST", body: JSON.stringify({ parent, displayName, timeZone, currencyCode }) });
  return { existing, create };
});

const createProperty = operation(function* (env: Parameters<typeof googleFetch>[0], args: Record<string, unknown>) {
  const { existing, create } = yield* planProperty(env, args);
  return { property: existing ?? (yield* create()), created: !existing };
});

export const planWebStream = operation(function* (env: Parameters<typeof googleFetch>[0], args: Record<string, unknown>) {
  const endpoint = `${ADMIN}/${propertyPath(args)}/dataStreams`;
  const url = URL.parse(str(args.site_url));
  const displayName = str(args.display_name).trim();
  if (!url || !["http:", "https:"].includes(url.protocol) || url.href !== url.origin + "/" || !displayName) {
    return yield* fail("Provide a web stream name and the site's HTTP or HTTPS homepage.");
  }
  const defaultUri = url.origin;
  const existing = yield* matchingResources(env, endpoint, "dataStreams", row =>
    row.type === "WEB_DATA_STREAM" && isRecord(row.webStreamData) && URL.parse(str(row.webStreamData.defaultUri))?.origin === defaultUri);
  const create = () => googleFetch(env, endpoint, {
    method: "POST", body: JSON.stringify({ type: "WEB_DATA_STREAM", displayName, webStreamData: { defaultUri } }),
  });
  return { existing, create };
});

const createWebStream = operation(function* (env: Parameters<typeof googleFetch>[0], args: Record<string, unknown>) {
  const { existing, create } = yield* planWebStream(env, args);
  const stream = existing ?? (yield* create());
  const measurementId = isRecord(stream.webStreamData) ? str(stream.webStreamData.measurementId) : "";
  if (!/^G-[A-Z0-9]+$/.test(measurementId)) return yield* fail("GA4 did not return a valid web measurement ID. Check the stream in Google Analytics.");
  return {
    stream, created: !existing, measurement_id: measurementId,
    tag_source: `https://www.googletagmanager.com/gtag/js?id=${measurementId}`,
    next_step: "Configure the existing Google tag with this measurement ID, or install it using the site's consent settings. Confirm a test visit in GA4 Realtime.",
  };
});

const webStreams = operation(function* (env: Parameters<typeof googleFetch>[0], args: Record<string, unknown>) {
  const query = new URLSearchParams({ pageSize: "200" });
  if (str(args.page_token)) query.set("pageToken", str(args.page_token));
  const data = yield* googleFetch(env, ADMIN + "/" + propertyPath(args) + "/dataStreams?" + query);
  const rows = Array.isArray(data.dataStreams) ? data.dataStreams : [];
  const streams = rows.filter(isRecord).flatMap(row => {
    const stream = row.webStreamData;
    if (row.type !== "WEB_DATA_STREAM" || !isRecord(stream)) return [];
    const url = URL.parse(str(stream.defaultUri));
    if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) return [];
    return [{ name: str(row.name), default_uri: url.origin, measurement_id: str(stream.measurementId) }];
  });
  return { streams, next: str(data.nextPageToken) || null };
});

export const ga4Pack: ConnectorPack = {
  id: "google-analytics",
  name: "Google Analytics 4",
  namespace: "ga4",
  authType: "oauth",
  blurb: "GA4 reporting over the same Google connection as Search Console.",
  provider: "Google",
  connectionId: "google",
  setupKind: "oauth-or-service-account",
  authLabel: "OAuth or service account",
  access: "Read + write actions",
  examples: [
    "Report sessions, users and conversions for a GA4 property",
    "Compare traffic between two periods",
    "Check realtime activity for a property",
  ],
  recommendation: "Pairs with Search Console",
  setupFields: [],
  credentialsPresent: googleConfigured,
  health: operation(function* (env) {
    const data = yield* googleFetch(env, `${ADMIN}/accountSummaries`);
    const accounts = Array.isArray(data.accountSummaries) ? data.accountSummaries : [];
    let count = 0;
    const items: string[] = [];
    const propertyIds: string[] = [];
    const parents: string[] = [];
    for (const acct of accounts) {
      if (!isRecord(acct)) continue;
      const id = /^accounts\/([1-9]\d{0,21})$/.exec(str(acct.account))?.[1];
      if (id) parents.push((str(acct.displayName) || "Analytics") + " · account ID " + id);
      const props = acct.propertySummaries;
      count += Array.isArray(props) ? props.length : 0;
      if (!Array.isArray(props)) continue;
      for (const prop of props) {
        if (!isRecord(prop)) continue;
        const name = str(prop.displayName) || str(prop.property);
        if (prop.property && propertyIds.length < 100) propertyIds.push(str(prop.property));
        if (name && items.length < 100) items.push(name);
      }
    }
    return { ok: true, detail: `${count} properties visible`, count, items, propertyIds, detail_secondary: parents.join(" / ") };
  }),
  tools: [
    acquisitionTool,
    {
      name: "ga4_create_property", namespace: "ga4", write: true,
      description: "Create a GA4 property in an existing Analytics account, or reuse a matching property. Requires Analytics Edit access.",
      inputSchema: obj({ account_id: { type: "string" }, display_name: { type: "string" }, time_zone: { type: "string" }, currency_code: { type: "string" } }, ["account_id", "display_name", "time_zone", "currency_code"]),
      handler: ({ env }, args) => createProperty(env, args),
    },
    {
      name: "ga4_create_web_stream", namespace: "ga4", write: true,
      description: "Create or reuse a GA4 web stream for a site and return its measurement ID for installing the Google tag.",
      inputSchema: obj({ property_id: { type: "string" }, display_name: { type: "string" }, site_url: { type: "string" } }, ["property_id", "display_name", "site_url"]),
      handler: ({ env }, args) => createWebStream(env, args),
    },
    {
      name: "ga4_list_properties",
      namespace: "ga4",
      description: "List GA4 accounts and properties the Google connection can access (account summaries).",
      inputSchema: obj(),
      write: false,
      handler: (ctx) => googleFetch(ctx.env, `${ADMIN}/accountSummaries?pageSize=200`),
    },
    {
      name: "ga4_list_web_streams", namespace: "ga4", write: false,
      description: "List a property's web streams with default origins and measurement IDs. Use next as page_token. Confirm tag installation separately.",
      inputSchema: obj({ property_id: { type: "string" }, page_token: { type: "string" } }, ["property_id"]),
      handler: ({ env }, args) => webStreams(env, args),
    },
    {
      name: "ga4_get_metadata",
      namespace: "ga4",
      description: "List the dimensions and metrics available for one GA4 property.",
      inputSchema: obj({ property_id: { type: "string" } }, ["property_id"]),
      write: false,
      handler: operation(function* (ctx, args) {
        return yield* googleFetch(ctx.env, `${DATA}/${propertyPath(args)}/metadata`);
      }),
    },
    {
      name: "ga4_run_report",
      namespace: "ga4",
      description: "Run a GA4 report: dimensions, metrics, date range (e.g. 28daysAgo to today), row limit up to 10,000.",
      inputSchema: obj(
        {
          property_id: { type: "string" },
          dimensions: { type: "array", items: { type: "string" } },
          metrics: { type: "array", items: { type: "string" } },
          start_date: { type: "string" },
          end_date: { type: "string" },
          limit: { type: "number" },
        },
        ["property_id", "metrics"],
      ),
      write: false,
      handler: (ctx, args) => runReport(ctx, args),
    },
    {
      name: "ga4_run_realtime_report",
      namespace: "ga4",
      description: "Run a GA4 realtime report (last 30 minutes) for one property.",
      inputSchema: obj(
        {
          property_id: { type: "string" },
          dimensions: { type: "array", items: { type: "string" } },
          metrics: { type: "array", items: { type: "string" } },
          limit: { type: "number" },
        },
        ["property_id", "metrics"],
      ),
      write: false,
      handler: (ctx, args) => runReport(ctx, args, true),
    },
    {
      name: "ga4_compare_periods",
      namespace: "ga4",
      description: "Composite: run the same report for two periods and return both plus per-row metric deltas for the first metric.",
      inputSchema: obj(
        {
          property_id: { type: "string" },
          dimensions: { type: "array", items: { type: "string" } },
          metrics: { type: "array", items: { type: "string" } },
          current_start: { type: "string" },
          current_end: { type: "string" },
          previous_start: { type: "string" },
          previous_end: { type: "string" },
          limit: { type: "number" },
        },
        ["property_id", "metrics", "current_start", "previous_start"],
      ),
      write: false,
      handler: operation(function* (ctx, args) {
        const current = yield* runReport(ctx, {
          ...args,
          start_date: args.current_start,
          end_date: args.current_end || "today",
        });
        const previous = yield* runReport(ctx, {
          ...args,
          start_date: args.previous_start,
          end_date: args.previous_end || args.current_start,
        });
        return { current, previous };
      }),
    },
  ],
};
