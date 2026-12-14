import type { Source } from "../signals/model";

export const EXPECTATIONS = ["index", "noindex", "redirect", "gone"] as const;
export const INSPECTORS = ["gsc", "bing"] as const;
export type Inspector = typeof INSPECTORS[number];
export type Expectation = typeof EXPECTATIONS[number];

export interface PageRecord {
  url: string;
  title: string;
  topic: string;
  intent: number;
  expectation: Expectation;
  canonical: string;
  evidence: string[];
  content_hash: string;
  modified_at: number | null;
  observed_at: number;
  links_known: number;
  revision: number;
  incoming: number;
  outgoing: number;
  broken: number;
  duplicates: number;
}

export interface Inspection {
  provider: Inspector;
  url: string;
  inspected_at: number;
  last_crawl: number | null;
  verdict: string;
  coverage: string;
  status: number | null;
  robots: string;
  indexing: string;
  fetch: string;
  canonical: string;
  declared: string;
  rich_results: string;
  inspection_link: string;
}

export interface PageIssue {
  kind: string;
  title: string;
  priority: number;
  action: string;
  evidence: string;
}

export interface PageSignals {
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
  google_ai_clicks?: number;
  google_ai_impressions?: number;
  bing_ai_citations?: number;
  bing_clicks?: number;
  bing_impressions?: number;
  bing_http?: number;
  clarity_sessions?: number;
  dead_click_rate?: number;
  rage_click_rate?: number;
  error_click_rate?: number;
  script_error_rate?: number;
  quick_back_rate?: number;
  excessive_scroll_rate?: number;
  scroll_depth_rate?: number;
  sessions?: number;
  key_events?: number;
  log_requests?: number;
  log_server_errors?: number;
  log_missing?: number;
  log_ai_requests?: number;
  log_ai_errors?: number;
  log_ai_referrals?: number;
  http_requests?: number;
  http_server_errors?: number;
  http_missing?: number;
  http_throttled?: number;
  http_redirects?: number;
  crawler_requests?: number;
  crawler_errors?: number;
  cited_answers?: number;
}

export interface PageDetails {
  release?: { check_id: string; observed_at: number; stale: boolean; outcome: string; status: number | null };
  url: string;
  inventory: PageRecord | null;
  metrics: PageSignals;
  checks: Partial<Record<Inspector, Inspection>>;
  latest_change: number | null;
  issues: PageIssue[];
  priority: number;
}

export const PAGE_VIEWS = ["all", "tracked", "discovered", "issues", "links", "indexing", "release", "ai", "conversions", "friction", "changed"] as const;
export const PAGE_ORDERS = ["priority", "clicks", "sessions", "key_events", "cited_answers", "last_change", "url"] as const;
export type PageSummary = Pick<PageDetails, "url" | "metrics" | "latest_change" | "priority"> & {
  title: string; topic: string; expectation: string; issues: string[]; first_issue: string;
};

export interface PageScope {
  reports: { source: Source; captured_at: number; period: string }[];
  limited: string[];
  coverage: string;
}

export interface PageListing extends PageScope {
  total: number;
  matched: number;
  pages: PageSummary[];
  next: number | null;
  stats: { tracked: number; issues: number; cited: number; with_events: number };
}

export interface PageView extends PageDetails, PageScope {
  answer_targets: import("../coverage/model").PageTarget[];
  bing_grounding: { query: string; citations: number }[];
  tasks: import("../tasks/model").TaskSummary[];
  links: { incoming: string[]; outgoing: string[]; broken: string[]; duplicates: string[]; suggested: string[] };
  queries: { query: string; clicks: number; impressions: number }[];
  examples: string[];
  changes: { id: string; title: string; occurred_at: number }[];
}
