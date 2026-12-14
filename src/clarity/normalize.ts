import type { DetailRow, ReportData } from "../signals/model";
import type { Finding } from "../signals/search";
import { isRecord, OpError, str } from "../util";

const types = [
  ["DeadClickCount", "dead_click", 5, "Check unresponsive controls", "Try buttons, links and elements that look interactive on mobile and desktop."],
  ["RageClickCount", "rage_click", 2, "Investigate repeated clicks", "Check how long controls take to respond, including loading and disabled states."],
  ["ErrorClickCount", "error_click", 2, "Reproduce clicks followed by errors", "Test the primary action and check the browser console for a reproducible failure."],
  ["ScriptErrorCount", "script_error", 10, "Triage browser errors", "Check recent releases and reproduce errors before attributing an impact on users."],
  ["QuickbackClick", "quick_back", 10, "Check why visitors return quickly", "Compare the search promise and landing page. A quick answer may also be a success."],
  ["ExcessiveScroll", "excessive_scroll", 5, "Check findability", "Test whether the key information is easy to locate and use on a phone."],
] as const;

function numeric(input: unknown, percent = false) {
  if (typeof input !== "number" && (typeof input !== "string" || !/^\d+(?:\.\d+)?$/.test(input))) return null;
  const value = Number(input);
  if (percent) return value >= 0 && value <= 100 ? Math.round(value * 10000) / 1000000 : null;
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function parseMetric(metric: string, entry: Record<string, unknown>, row: DetailRow) {
  if (metric === "Traffic") {
    row.sessions = numeric(entry.totalSessionCount);
    row.bot_sessions = numeric(entry.totalBotSessionCount);
  } else if (metric === "ScrollDepth") {
    row.scroll_depth_rate = numeric(entry.averageScrollDepth, true);
  } else {
    const type = types.find(t => t[0] === metric);
    if (!type) return;
    const count = numeric(entry.sessionsCount);
    row[type[1] + "_sample"] = count;
    row[type[1] + "_rate"] = count ? numeric(entry.sessionsWithMetricPercentage, true) : null;
  }
}

function grouped(raw: unknown, allowed: Set<string>) {
  if (!Array.isArray(raw)) throw new OpError("Unexpected Clarity export. Check the project and API version.");
  const pages = new Map<string, DetailRow>();
  let capped = false;
  const metrics = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item) || !Array.isArray(item.information)) continue;
    const name = str(item.metricName);
    if (name !== "Traffic" && name !== "ScrollDepth" && !types.some(t => t[0] === name)) continue;
    metrics.add(name);
    if (item.information.length >= 1000) capped = true;
    for (const entry of item.information.slice(0,1000)) {
      if (!isRecord(entry)) continue;
      const page = str(entry.Url ?? entry.URL ?? entry.url);
      if (!allowed.has(page)) continue;
      const row = pages.get(page) ?? { page };
      parseMetric(name, entry, row);
      pages.set(page, row);
    }
  }
  if (raw.length && !metrics.size) throw new OpError("Clarity did not return recognized URL metrics.");
  return { rows: [...pages.values()], capped, metrics };
}

export function frictionIssue(row: DetailRow): Finding | undefined {
  let best: Finding | undefined;
  for (const [, key, threshold, title, action] of types) {
    const rate = Number(row[key + "_rate"]);
    const sample = Number(row[key + "_sample"]);
    if (!(sample >= 20 && rate * 100 >= threshold && rate * sample >= 3)) continue;
    const priority = Math.min(90, Math.round(39 + 17 * Math.log10(1 + rate * sample)));
    if (best && best.priority >= priority) continue;
    const label = key.replaceAll("_", " ");
    const evidence = "Clarity reported a " + label + " rate of " + (rate * 100).toFixed(1) + "% across " + sample + " sessions.";
    best = { kind: "friction_" + key, title, action, url: str(row.page), priority, evidence };
  }
  return best;
}

export function frictionReport(raw: unknown, site: string, inventory: string[], now: number): ReportData {
  const allowed = new Set(inventory.filter(url => url.startsWith(site) && url.length <= 700 && !/[?#@]|%40/i.test(url)));
  const { rows, capped, metrics } = grouped(raw, allowed);
  const ordered = rows.map(row => ({ row, issue: frictionIssue(row) })).sort((a,b) =>
    (b.issue?.priority ?? 0) - (a.issue?.priority ?? 0) || Number(b.row.sessions ?? 0) - Number(a.row.sessions ?? 0));
  const pages = ordered.slice(0,1000).map(item => item.row);
  const findings = ordered.flatMap(item => item.issue ? [item.issue] : []);
  const comparable = rows.some(row => types.some(t => Number(row[t[1] + "_sample"]) >= 20 && typeof row[t[1] + "_rate"] === "number"));
  const affected = (key: string) => {
    const usable = rows.filter(row => Number(row[key + "_sample"]) >= 20 && typeof row[key + "_rate"] === "number");
    return usable.length ? usable.filter(row => Number(row[key + "_rate"]) > 0).length : null;
  };
  const end = new Date(now * 1000).toISOString().slice(0,16).replace("T"," ");
  return {
    period: "Trailing 24 hours requested " + end + " UTC",
    coverage: "Exact public inventory URLs only. A session can touch several pages. Rates use each metric’s own session sample. " +
      "Findings require 20 sessions and an estimated 3 affected sessions. Investigate before drawing conclusions." +
      (capped || rows.length > 1000 ? " Up to 1,000 rows per metric and 1,000 pages shown." : "") +
      (metrics.size < types.length + 2 ? " Some metrics were unavailable." : "") +
      (rows.length ? "" : " No matching pages. Check the project, inventory and recent traffic."),
    metrics: { pages: rows.length, flagged_pages: comparable ? findings.length : null,
      dead_click_pages: affected("dead_click"), rage_click_pages: affected("rage_click"), script_error_pages: affected("script_error") },
    tables: { Pages: pages }, findings: findings.slice(0,30),
  };
}
