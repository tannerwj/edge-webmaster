import * as Effect from "effect/Effect";
import { operation, fail, validate } from "../effects/program";
import { acquisitionTool, analyticsTable } from "../signals/acquisition";
import { googleConfigured, googleFetch, googleReport, withGoogleReads } from "../google";
import { connectorReads, obj, type ConnectorPack, type Env, type ToolCtx } from "../registry";
import { clampInt, isRecord, OpError, str, strList } from "../util";

const DATA = "https://analyticsdata.googleapis.com/v1beta";
const ADMIN = "https://analyticsadmin.googleapis.com/v1beta";

function propertyPath(args: Record<string, unknown>): string {
  const id = str(args.property_id).replace(/^properties\//, "");
  if (!/^\d+$/.test(id)) throw new OpError("property_id is required (numeric GA4 property id).");
  return `properties/${id}`;
}

const runReport = operation(function* (ctx: ToolCtx, args: Record<string, unknown>, realtime: boolean = false) {
  const body: Record<string, unknown> = {
    dimensions: strList(args.dimensions).map((name) => ({ name })),
    metrics: strList(args.metrics).map((name) => ({ name })),
    limit: String(clampInt(args.limit, 1, 10000, 100)),
  };
  if (!realtime) body.dateRanges = [{ startDate: str(args.start_date) || "28daysAgo", endDate: str(args.end_date) || "today" }];
  const verb = realtime ? "runRealtimeReport" : "runReport";
  return yield* googleReport(ctx.env, DATA + "/" + propertyPath(args) + ":" + verb, body);
});

const matchingResources = operation(function* (env: Env, endpoint: string, field: string, matches: (item: Record<string, unknown>) => boolean) {
  const found: Record<string, unknown>[] = [];
  let pageToken = "";
  for (let page = 0; page < 10; page++) {
    const url = new URL(endpoint);
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const data = yield* googleFetch(env, url.href);
    const rows = data[field];
    if (rows !== undefined && (!Array.isArray(rows) || !rows.every(isRecord)) ||
        data.nextPageToken !== undefined && typeof data.nextPageToken !== "string")
      return yield* fail("GA4 returned an unreadable resource list.");
    if (Array.isArray(rows)) found.push(...rows.filter(matches));
    if (found.length > 1) return yield* fail("Several matching resources exist. Check the duplicate names or stream URLs in Analytics Admin.");
    pageToken = str(data.nextPageToken);
    if (!pageToken) break;
  }
  if (pageToken) return yield* fail("Too many GA4 resources to identify a unique match.");
  return found[0];
});

export const planProperty = operation(function* (env: Env, args: Record<string, unknown>) {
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

const createProperty = operation(function* (env: Env, args: Record<string, unknown>) {
  const { existing, create } = yield* planProperty(env, args);
  return { property: existing ?? (yield* create()), created: !existing };
});

export const planWebStream = operation(function* (env: Env, args: Record<string, unknown>) {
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

const createWebStream = operation(function* (env: Env, args: Record<string, unknown>) {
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

const webStreams = operation(function* (env: Env, args: Record<string, unknown>) {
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

function exact(fieldName: string, value: string) {
  return { filter: { fieldName, stringFilter: { matchType: "EXACT", value } } };
}

const lastActivity = operation(function* (env: Env, resource: string, stream: string, host: string) {
  const dimensions = ["streamId", "hostName", "dateHourMinute"];
  const data = yield* googleReport(env, DATA + "/" + resource + ":runReport", {
    dimensions: dimensions.map(name => ({ name })), metrics: [{ name: "eventCount" }],
    dateRanges: [{ startDate: "89daysAgo", endDate: "today" }],
    dimensionFilter: { andGroup: { expressions: [exact("streamId", stream), exact("hostName", host)] } },
    orderBys: [{ dimension: { dimensionName: "dateHourMinute" }, desc: true }], limit: "1",
  });
  return yield* validate(() => {
    const row = analyticsTable(data, dimensions, 1, ["eventCount"]).rows[0];
    const metadata = isRecord(data.metadata) ? data.metadata : {};
    if (!row && !metadata.subjectToThresholding)
      return { state: "no_data", last_event_minute: null };
    const minute = str(row?.dateHourMinute);
    const local = minute.replace(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/, "$1-$2-$3T$4:$5");
    const time_zone = str(metadata.timeZone);
    if (row?.streamId !== stream || str(row.hostName).toLowerCase() !== host || !(Number(row.event_count) > 0) ||
        !/^[a-zA-Z0-9_/+-]{1,64}$/.test(time_zone) || !/^\d{12}$/.test(minute) || !Number.isFinite(Date.parse(local + "Z")))
      throw new OpError("Could not confirm GA4 history.");
    return { state: "observed", last_event_minute: local, time_zone };
  });
});

const activity = operation(function* (env: Env, property: string, site: string) {
  const resource = propertyPath({ property_id: property });
  const stream = yield* matchingResources(env, ADMIN + "/" + resource + "/dataStreams", "dataStreams", row =>
    row.type === "WEB_DATA_STREAM" && isRecord(row.webStreamData) && URL.parse(str(row.webStreamData.defaultUri))?.href === site);
  const id = /^properties\/(\d+)\/dataStreams\/([1-9]\d*)$/.exec(str(stream?.name));
  if (!id || id[1] !== property) return yield* fail("No matching GA4 web stream. Check the default URL for this exact site in Analytics Admin.");
  const streamId = id[2]!;
  const measures = ["activeUsers", "eventCount", "screenPageViews"];
  const data = yield* googleReport(env, DATA + "/" + resource + ":runRealtimeReport", {
    dimensions: [{ name: "streamId" }], metrics: measures.map(name => ({ name })), limit: "1",
    dimensionFilter: exact("streamId", streamId),
  });
  const { rows, capped } = analyticsTable(data, ["streamId"], 1, measures);
  const row = rows[0];
  if (capped || (row && row.streamId !== streamId)) return yield* fail("GA4 did not confirm the requested stream. No counts returned.");
  const events = Number(row?.event_count ?? 0);
  const history = events > 0 ? undefined : yield* Effect.orElseSucceed(lastActivity(env, resource, streamId, new URL(site).hostname),
    () => ({ state: "unavailable", last_event_minute: null }));
  const diagnostic = history?.state === "observed" && "time_zone" in history
    ? "Last reported event on this host and stream at " + history.last_event_minute?.replace("T", " ") + " " + history.time_zone + ". The current tag is unconfirmed."
    : history?.state === "no_data" ? "No events reported for this host and stream in 90 days. Processing can take 24–48 hours."
    : "Could not confirm historical activity on this host. Retry later.";
  return { site_url: site, stream_id: streamId, minutes: 30, state: events > 0 ? "receiving" : "no_recent_events",
    active_users: row?.active_users ?? null, event_count: row?.event_count ?? null, page_views: row?.screen_page_views ?? null,
    history: history && { ...history, days: 90 },
    note: events > 0 ? "GA4 received events on this stream. Shared tags can send events from other hosts." :
      diagnostic + " Test a consented visit, check the tag and browser blockers, then retry in a few minutes." };
});

export function realtime(env: Env, property: string, site: string) {
  return withGoogleReads(env, activity(env, property, site));
}

const text = { type: "string" };
const strings = { type: "array", items: text };
const reportFields = { property_id: text, dimensions: strings, metrics: strings, limit: { type: "number" } };
const read = connectorReads("ga4");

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
    read("list_properties", "List GA4 accounts and properties the Google connection can access (account summaries).",
      obj(), ctx => googleFetch(ctx.env, ADMIN + "/accountSummaries?pageSize=200")),
    read("list_web_streams", "List a property's web streams with default origins and measurement IDs. Use next as page_token. Confirm tag installation separately.",
      obj({ property_id: text, page_token: text }, ["property_id"]), ({ env }, args) => webStreams(env, args)),
    read("get_metadata", "List the dimensions and metrics available for one GA4 property.",
      obj({ property_id: text }, ["property_id"]), operation(function* ({ env }, args) {
        return yield* googleFetch(env, DATA + "/" + propertyPath(args) + "/metadata");
      })),
    read("run_report", "Run a GA4 report with dimensions, metrics, date range (e.g. 28daysAgo to today) and up to 10,000 rows.",
      obj({ ...reportFields, start_date: text, end_date: text }, ["property_id", "metrics"]), (ctx, args) => runReport(ctx, args)),
    read("run_realtime_report", "Run a GA4 realtime report (last 30 minutes) for one property.",
      obj(reportFields, ["property_id", "metrics"]), (ctx, args) => runReport(ctx, args, true)),
    read("compare_periods", "Run the same GA4 report for two periods and return both tables.",
      obj({ ...reportFields, current_start: text, current_end: text, previous_start: text, previous_end: text },
        ["property_id", "metrics", "current_start", "previous_start"]), operation(function* (ctx, args) {
          const current = yield* runReport(ctx, { ...args, start_date: args.current_start, end_date: args.current_end || "today" });
          const previous = yield* runReport(ctx, { ...args, start_date: args.previous_start, end_date: args.previous_end || args.current_start });
          return { current, previous };
        })),
  ],
};
