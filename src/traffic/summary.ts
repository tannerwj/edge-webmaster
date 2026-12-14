import type { Metrics, ReportData } from "../signals/model";
import type { Finding } from "../signals/search";
import { groups, type Group } from "./groups";
import { LIMIT, type Selection } from "./request";

function totals(rows: Group[]) {
  const sum = (match: (status: number) => boolean) => rows.reduce((n,g) => n + (match(g.status) ? g.count : 0),0);
  const requests = sum(() => true);
  const server_errors = sum(s => s >= 500 && s < 600);
  const client_errors = sum(s => s >= 400 && s < 500);
  return {
    requests, server_errors, client_errors, server_error_rate: requests ? server_errors/requests : null,
    missing: sum(s => s === 404 || s === 410), throttled: sum(s => s === 429),
    redirects: sum(s => [301,302,303,307,308].includes(s)),
    bytes: rows.reduce((n,r) => n+r.bytes,0),
  };
}

export function metrics(rows: Group[]): Metrics {
  const values = totals(rows);
  return rows.length ? values : Object.fromEntries(Object.keys(values).map(k => [k,null]));
}

function grouped(rows: Group[], key: "path" | "hour") {
  const grouped = new Map<string,Group[]>();
  for (const row of rows) {
    const items = grouped.get(row[key]) ?? [];
    items.push(row);
    grouped.set(row[key],items);
  }
  return Array.from(grouped,([label,items]) => ({ label,...totals(items) }));
}

function hourly(rows: Group[], selected: Selection) {
  if (rows.length === LIMIT) return [];
  const points = new Map(grouped(rows,"hour").map(({ label,...values }) => [label,values]));
  return Array.from({ length: selected.hours }, (_,i) => {
    const hour_utc = new Date(Date.parse(selected.start)+i*3600000).toISOString().slice(0,13)+":00";
    return { hour_utc,...(points.get(hour_utc) ?? metrics([])) };
  });
}

function incident(t: ReturnType<typeof totals>, url?: string): Finding[] {
  const { requests, server_errors, missing, throttled } = t;
  const common = { url, action: "Compare the affected hours with releases and origin logs. Verify the live response and intended routing before changing the page." };
  const findings: Finding[] = [];
  if (server_errors >= 3) findings.push({ ...common,kind:"http_server",priority: server_errors/requests >= .05 ? 94 : 76,
    title: url ? "Investigate server errors on a tracked page" : "Investigate server errors on this host",
    evidence: server_errors + " of " + requests + " reported requests returned 5xx responses." });
  if (url && missing >= 3) findings.push({ ...common,kind:"http_missing",priority: 77,title:"Check missing responses on an expected page",
    evidence: missing + " reported requests returned 404 or 410 for this tracked public path." });
  if (throttled >= 10) findings.push({ ...common,kind:"http_rate",priority: 61,title:"Review request throttling",
    evidence: throttled + " reported requests returned 429. Verify whether the limit is intentional." });
  return findings;
}

const coverage = "Cloudflare edge requests to the exact hostname, including HTTP and HTTPS, all methods, bots and asset requests. " +
  "Counts may be sampled. One person can make many requests. Totals do not establish unique visitors, browser sessions or origin hits. Rates use the reported request count. " +
  "Only complete UTC hours are requested. Empty results and unreported hours are unknown. Paths combine query variants.";

export function httpReport(data: unknown, s: Selection): ReportData {
  const result = groups(data,s);
  const truncated = [result.pages,result.hourly,result.cache].some(rows => rows.length === LIMIT);
  const paths = result.pages.length < LIMIT ? grouped(result.pages,"path").sort((a,b) => b.requests-a.requests) : [];
  const pages = paths.map(({ label,...values }) => ({ page: s.site.slice(0,-1) + label,...values }));
  const current = metrics(result.current);
  const previous = metrics(result.previous);
  const checks = s.paths.length ? " Requested " + s.paths.length + " tracked public paths, " + pages.length + " returned." : "";
  const warnings = truncated ? " A detail table hit the row limit and is omitted." : "";
  const findings = [
    ...incident(totals(result.current),s.page ? s.site.slice(0,-1) + s.page : undefined),
    ...pages.flatMap(page => incident(page,page.page)),
  ].sort((a,b) => b.priority-a.priority).slice(0,20);
  return {
    metrics: current, previous, period: s.start + " – " + s.end,
    coverage: coverage + " Prior window " + s.prior + " – " + s.start + "." + checks + warnings,
    tables: {
      Hourly: hourly(result.hourly,s),
      Status: result.current.map(r => ({ status:r.status,requests:r.count,bytes:r.bytes,average_sample_interval:r.interval })),
      Cache: result.cache.length < LIMIT ? result.cache.map(r => ({ cache:r.cache,requests:r.count,bytes:r.bytes })) : [],
      Pages: pages,
    },
    findings,
  };
}
