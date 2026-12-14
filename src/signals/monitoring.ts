import { choice, integer } from "../sites/validate";
import { isRecord, OpError } from "../util";
import { SOURCES, type Summary, type Source } from "./model";
import type { Finding } from "./search";

export const TARGETS: Record<Source, string[]> = {
  evidence: ["conflicting_claims", "stale_checks", "missing_primary"],
  release: ["blockers", "review", "incomplete", "retest"],
  logs: ["requests","server_errors","client_errors","denied","throttled","missing","ai_requests","ai_errors","ai_referrals","age_days"],
  sitemaps: ["files","issues","conflicts","missing","date_issues","child_issues","untracked","duplicates"],
  links: ["unreached","deep","high_intent_unreached","required","unchecked","max_depth","reachable"],
  inventory: ["pages", "flagged", "broken_links", "duplicate_pages"],
  search: ["clicks", "impressions", "ctr", "position"],
  google_ai: ["clicks", "impressions", "ctr"],
  bing_ai: ["citations", "average_cited_pages", "page_rows", "query_rows"],
  bing: ["issue_records", "page_records"],
  analytics: ["sessions", "key_events", "ai_sessions", "ai_key_events"],
  http: ["requests", "server_errors", "server_error_rate", "client_errors", "missing", "throttled", "redirects", "bytes"],
  referrals: ["referral_requests"], crawl: ["error_requests", "requests"],
  visibility: ["recommendation_rate", "mention_rate", "citation_rate", "first_rate", "fact_issues", "reviewed", "recheck_targets", "supported_questions"],
  friction: ["flagged_pages", "dead_click_pages", "rage_click_pages", "script_error_pages"],
  vitals: ["phone_lcp_ms", "phone_cls", "phone_inp_ms", "desktop_lcp_ms", "desktop_cls", "desktop_inp_ms"],
  speed: ["mobile_score"], indexnow: ["verified"],
};
export const CONDITIONS = ["below", "above", "drop_percent", "rise_percent"] as const;
export type Condition = typeof CONDITIONS[number];
export interface Rule { metric: string; condition: Condition; threshold: number }

export interface Watch {
  id: string;
  source: Source;
  every_days: number;
  rule: Rule | null;
  last_attempt: number | null;
  last_failure: string | null;
  due_at: number;
  due: boolean;
  state: "clear" | "triggered" | "unknown" | "off";
}

export function isRate(metric: string) {
  return metric.endsWith("_rate") || metric === "ctr";
}

function hasPrevious(source: Source, key: string) {
  if (source === "logs") return key!=="age_days";
  if (source === "bing_ai") return ["citations", "average_cited_pages"].includes(key);
  if (source === "http" || source === "search" || source === "google_ai" || source === "vitals") return true;
  return source === "analytics" && ["sessions", "key_events"].includes(key);
}

export function conditionsFor(source: Source, metric: string) {
  return hasPrevious(source, metric) ? CONDITIONS : CONDITIONS.slice(0, 2);
}

export function ruleFor(source: Source, value: unknown): Rule | null {
  if (value == null) return null;
  if (!isRecord(value)) throw new OpError("Provide a metric, condition and threshold.");
  const metric = choice(value.metric, TARGETS[source]);
  const condition = choice(value.condition, conditionsFor(source, metric));
  const threshold = value.threshold;
  if (typeof threshold !== "number" || !Number.isFinite(threshold) || threshold < 0 || threshold > 1e13)
    throw new OpError("Choose a nonnegative threshold.");
  if (condition.endsWith("_percent") && threshold === 0) throw new OpError("Use a positive percentage.");
  if (condition === "drop_percent" && threshold > 100) throw new OpError("Use a drop of up to 100 percent.");
  if (isRate(metric) && !condition.endsWith("_percent") && threshold > 1)
    throw new OpError("Use a fraction between 0 and 1 for a rate threshold.");
  return { metric, condition, threshold };
}

export function nextDue(last: number | undefined, days: number, lease: number) {
  const day = 86400;
  return Math.max(lease, last ? (Math.floor(last / day) + integer(days, 1, 90, "Frequency")) * day : 0);
}

function display(n: number, rate: boolean) {
  return Number((n * (rate ? 100 : 1)).toFixed(2)) + (rate ? "%" : "");
}

export function conditionState(rule: Rule | null, report?: Summary): Watch["state"] {
  if (!rule) return "off";
  const { condition, metric, threshold } = rule;
  const current = report?.metrics[metric];
  if (current == null) return "unknown";
  if (condition === "above") return current > threshold ? "triggered" : "clear";
  if (condition === "below") return current < threshold ? "triggered" : "clear";
  const prior = report?.previous?.[metric];
  if (prior == null || prior <= 0) return "unknown";
  const difference = condition === "drop_percent" ? prior - current : current - prior;
  return difference * 100 >= prior * threshold ? "triggered" : "clear";
}

export function thresholdFinding(watch: Watch, report: Summary): Finding[] {
  if (watch.state !== "triggered" || !watch.rule) return [];
  const { metric, condition, threshold } = watch.rule;
  const value = report.metrics[metric]!;
  const previous = report.previous?.[metric];
  const format = (n: number) => display(n, isRate(metric));
  const names = { below: "below", above: "above", drop_percent: "drop of at least", rise_percent: "rise of at least" };
  const target = condition.endsWith("_percent") ? threshold + "%" : format(threshold);
  const earlier = previous != null ? " vs " + format(previous) + " in the prior period" : "";
  return [{
    priority: 96, kind: "threshold", title: SOURCES[watch.source].name + " · " + metric.replaceAll("_", " "),
    evidence: `${report.period} · ${format(value)}${earlier}. Alert condition is ${names[condition]} ${target}.`,
    action: "Validate coverage and reporting dates, then compare recent site changes before acting.",
  }];
}
