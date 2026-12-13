import { googleFetch } from "../google";
import { obj, type ToolDef, type ToolCtx } from "../registry";
import { clampInt, isRecord, OpError, str } from "../util";
import { dates } from "./period";
import type { ReportData, DetailRow } from "./model";

const referrers = [
  "chatgpt.com", "chat.openai.com", "perplexity.ai", "claude.ai", "copilot.microsoft.com",
  "gemini.google.com", "grok.com", "you.com", "deepseek.com", "meta.ai", "mistral.ai",
];

export function aiSource(value: string) {
  const source = value.toLowerCase().trim();
  return referrers.some(domain => source === domain || source.endsWith("." + domain));
}

function unpack(rows: unknown, names: string[]) {
  if (!Array.isArray(rows)) return [];
  return rows.filter(isRecord).flatMap(row => {
    if (!Array.isArray(row.metricValues)) return [];
    const metrics = row.metricValues.map(m => Number(isRecord(m) ? m.value : NaN));
    const fields = Array.isArray(row.dimensionValues) ? row.dimensionValues.map(f => isRecord(f) ? str(f.value) : "") : [];
    if (!metrics.every(Number.isFinite) || metrics.length !== 2 || fields.length !== names.length) return [];
    const item: DetailRow = { sessions: metrics[0]!, key_events: metrics[1]! };
    for (const [index, name] of names.entries()) item[name] = fields[index]!;
    return [item];
  });
}

type Window = { start_date: string; end_date: string };

export async function analyticsRows(ctx: ToolCtx, property: string, host: string, range: Window, dimensions: string[], limit: number, path = "") {
  const hostMatch = { filter: { fieldName: "hostName", stringFilter: { matchType: "EXACT", value: host, caseSensitive: false } } };
  const pathMatch = { filter: { fieldName: "landingPage", stringFilter: { matchType: "EXACT", value: path, caseSensitive: true } } };
  const request = {
    dimensions: dimensions.map(name => ({ name })),
    metrics: [{ name: "sessions" }, { name: "keyEvents" }],
    dateRanges: [{ startDate: range.start_date, endDate: range.end_date }],
    dimensionFilter: path ? { andGroup: { expressions: [hostMatch, pathMatch] } } : hostMatch,
    orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
    limit: String(limit),
  };
  const data = await googleFetch(ctx.env, `https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`,
    { method: "POST", body: JSON.stringify(request) });
  return { rows: unpack(data.rows, dimensions), capped: Number(data.rowCount) > limit };
}

async function acquisition(ctx: ToolCtx, args: Record<string, unknown>): Promise<ReportData> {
  const property = str(args.property_id).replace(/^properties\//, "");
  const host = str(args.hostname).toLowerCase();
  if (!/^\d+$/.test(property) || !/^[a-z0-9.-]{1,253}$/.test(host)) throw new OpError("Use a GA4 property ID and hostname without a scheme or path.");
  const range = dates(clampInt(args.days, 7, 90, 28), args.end_date);
  const [totals, previous, sources, landings] = await Promise.all([
    analyticsRows(ctx, property, host, range.current, [], 1),
    analyticsRows(ctx, property, host, range.previous, [], 1),
    analyticsRows(ctx, property, host, range.current, ["sessionSource"], 1000),
    analyticsRows(ctx, property, host, range.current, ["landingPage"], 100),
  ]);
  const subset = sources.rows.filter(row => aiSource(str(row.sessionSource)));
  const summary = (row?: DetailRow) => ({
    sessions: typeof row?.sessions === "number" ? row.sessions : null,
    key_events: typeof row?.key_events === "number" ? row.key_events : null,
  });
  const known = (key: string) => sources.rows.length ? subset.reduce((sum, r) => sum + Number(r[key]), 0) : null;
  return {
    period: range.current.start_date + " – " + range.current.end_date,
    coverage: `GA4 for ${host}. AI traffic uses identifiable referral domains${sources.capped ? " in the top 1,000 session sources" : ""}. Direct and unattributed visits may be missing. Key events reflect property settings.`,
    metrics: { ...summary(totals.rows[0]), ai_sessions: known("sessions"), ai_key_events: known("key_events") },
    previous: summary(previous.rows[0]),
    tables: { "AI sources": subset, "Session sources": sources.rows.slice(0, 30), "Landing pages": landings.rows },
  };
}

export const acquisitionTool: ToolDef = {
  name: "ga4_get_acquisition", namespace: "ga4", write: false,
  description: "Get sessions, key events and identifiable AI referrals for an exact hostname. Includes landing pages and prior-period totals.",
  inputSchema: obj({ property_id: { type: "string" }, hostname: { type: "string" }, days: { type: "integer" }, end_date: { type: "string" } },
    ["property_id", "hostname"]),
  handler: acquisition,
};
