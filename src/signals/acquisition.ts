import * as Effect from "effect/Effect";
import { operation, fail, type Steps } from "../effects/program";
import { googleReport, withGoogleReads } from "../google";
import { obj, type ToolDef, type ToolCtx } from "../registry";
import { clampInt, isRecord, OpError, str } from "../util";
import { dates, dayOffset, REPORT_DELAY_DAYS, REPORT_ZONE } from "./period";
import type { ReportData, DetailRow } from "./model";

const referrers = [
  "chatgpt.com", "chat.openai.com", "perplexity.ai", "claude.ai", "copilot.microsoft.com",
  "gemini.google.com", "grok.com", "you.com", "deepseek.com", "meta.ai", "mistral.ai",
];

export function aiSource(value: string) {
  const source = value.toLowerCase().trim();
  return referrers.some(domain => source === domain || source.endsWith("." + domain));
}

const malformed = (part: string) => new OpError("Google Analytics returned an invalid report (" + part + "). Check the report format before retrying.");
const metrics = ["sessions", "keyEvents"];

function checkHeaders(headers: unknown, names: string[]) {
  if (headers === undefined) return;
  if (!Array.isArray(headers) || headers.length !== names.length ||
    !headers.every((h, i) => isRecord(h) && h.name === names[i])) throw malformed("column headers");
}

function unpackRow(row: unknown, names: string[], measures: string[]) {
  if (!isRecord(row) || !Array.isArray(row.metricValues)) throw malformed("missing metrics");
  const values = row.metricValues.map(m =>
    isRecord(m) && (typeof m.value === "number" || str(m.value).trim()) ? Number(m.value) : NaN);
  const fields = row.dimensionValues === undefined ? [] : row.dimensionValues;
  if (!values.every(n => Number.isFinite(n) && n >= 0) || values.length !== measures.length ||
    !Array.isArray(fields) || fields.length !== names.length) throw malformed("row values");
  const item: DetailRow = {};
  measures.forEach((key, i) => { item[key.replace(/[A-Z]/g, c => "_" + c.toLowerCase())] = values[i]!; });
  for (const [index, name] of names.entries()) {
    const field: unknown = fields[index];
    if (!isRecord(field) || typeof field.value !== "string") throw malformed("dimensions");
    item[name] = field.value;
  }
  return item;
}

// Google can omit all zero-valued fields, even headers, for empty dimensionless totals.
function emptyEnvelope(data: Record<string, unknown>, dimensions: string[], explicit: boolean) {
  if (data.rowCount !== undefined) return data.rowCount === 0;
  if (data.metricHeaders !== undefined || explicit) return true;
  return !dimensions.length && data.kind === "analyticsData#runReport" && isRecord(data.metadata) &&
    !!str(data.metadata.timeZone).trim() && /^[A-Z]{3}$/.test(str(data.metadata.currencyCode));
}

export function analyticsTable(data: Record<string, unknown>, names: string[], limit: number, measures = metrics) {
  const { rows, rowCount, metricHeaders, dimensionHeaders, metadata } = data;
  checkHeaders(metricHeaders, measures);
  checkHeaders(dimensionHeaders, names);
  if (rowCount !== undefined && (typeof rowCount !== "number" || !Number.isSafeInteger(rowCount) || rowCount < 0))
    throw malformed("row count");
  const empty = isRecord(metadata) && !!str(metadata.emptyReason).trim();
  if (rows === undefined && emptyEnvelope(data, names, empty))
    return { rows: [], capped: false };
  if (!Array.isArray(rows) || rows.length > limit || (empty && rows.length) ||
    (rowCount !== undefined && (rows.length > rowCount || (!rows.length && rowCount > 0)))) throw malformed("rows and count");
  return { rows: rows.map(row => unpackRow(row, names, measures)), capped: rowCount !== undefined && rowCount > limit };
}

type Window = { start_date: string; end_date: string };

export const analyticsRows = operation(function* (ctx: ToolCtx, property: string, host: string, range: Window, dimensions: string[], limit: number, path: string = "") {
  const hostMatch = { filter: { fieldName: "hostName", stringFilter: { matchType: "EXACT", value: host, caseSensitive: false } } };
  const pathMatch = { filter: { fieldName: "landingPage", stringFilter: { matchType: "EXACT", value: path, caseSensitive: true } } };
  const request = {
    dimensions: dimensions.map(name => ({ name })),
    metrics: metrics.map(name => ({ name })),
    dateRanges: [{ startDate: range.start_date, endDate: range.end_date }],
    dimensionFilter: path ? { andGroup: { expressions: [hostMatch, pathMatch] } } : hostMatch,
    orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
    limit: String(limit),
  };
  const data = yield* googleReport(ctx.env, `https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`,
    request);
  return analyticsTable(data, dimensions, limit);
});

const acquisition = operation(function* (ctx: ToolCtx, args: Record<string, unknown>): Steps<ReportData> {
  const property = str(args.property_id).replace(/^properties\//, "");
  const host = str(args.hostname).toLowerCase();
  if (!/^\d+$/.test(property) || !/^[a-z0-9.-]{1,253}$/.test(host)) return yield* fail("Use a GA4 property ID and hostname without a scheme or path.");
  const range = dates(clampInt(args.days, 7, 90, 28), args.end_date);
  const [totals, previous, sources, landings] = yield* Effect.all([
    analyticsRows(ctx, property, host, range.current, [], 1),
    analyticsRows(ctx, property, host, range.previous, [], 1),
    analyticsRows(ctx, property, host, range.current, ["sessionSource"], 1000),
    analyticsRows(ctx, property, host, range.current, ["landingPage"], 100),
  ], { concurrency: 4 });
  const subset = sources.rows.filter(row => aiSource(str(row.sessionSource)));
  const summary = (row?: DetailRow) => ({
    sessions: typeof row?.sessions === "number" ? row.sessions : null,
    key_events: typeof row?.key_events === "number" ? row.key_events : null,
  });
  const known = (key: string) => sources.rows.length ? subset.reduce((sum, r) => sum + Number(r[key]), 0) : null;
  const empty = !totals.rows.length && !sources.rows.length && !landings.rows.length;
  const end = range.current.end_date;
  const window = args.end_date === undefined ? {
    anchor: REPORT_ZONE, as_of: dayOffset(end, REPORT_DELAY_DAYS), included_on: dayOffset(end, REPORT_DELAY_DAYS * 2),
  } : undefined;
  const cutoff = window ? ` The default window ends three days back. Visits dated ${window.as_of} enter it on ${window.included_on} Pacific time.` : "";
  const notice = empty ? " No data in this window. GA4 processing can take 24–48 hours. Check recent activity with sites.realtime." : "";
  return {
    reporting: { ...range.current, status: empty ? "no_data" : "data", ...window },
    period: range.current.start_date + " – " + range.current.end_date,
    coverage: `GA4 for ${host} through ${end}.${notice}${cutoff} AI traffic uses identifiable referral domains${sources.capped ? " in the top 1,000 session sources" : ""}. Direct and unattributed visits may be missing. Key events reflect property settings.`,
    metrics: { ...summary(totals.rows[0]), ai_sessions: known("sessions"), ai_key_events: known("key_events") },
    previous: summary(previous.rows[0]),
    tables: { "AI sources": subset, "Session sources": sources.rows.slice(0, 30), "Landing pages": landings.rows },
  };
});

export const acquisitionTool: ToolDef = {
  name: "ga4_get_acquisition", namespace: "ga4", write: false,
  description: "Get sessions, key events and identifiable AI referrals for an exact hostname. Includes landing pages and prior-period totals.",
  inputSchema: obj({ property_id: { type: "string" }, hostname: { type: "string" }, days: { type: "integer" }, end_date: { type: "string" } },
    ["property_id", "hostname"]),
  handler: (ctx, args) => withGoogleReads(ctx.env, acquisition(ctx, args)),
};
