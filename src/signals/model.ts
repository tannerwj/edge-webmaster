import type { Watch } from "./monitoring";
import type { Finding } from "./search";

export const SOURCES = {
  release: { name: "Release checks", provider: "sites" },
  logs: { name: "Server logs", provider: "sites" },
  sitemaps: { name: "Sitemap checks", provider: "sites" },
  links: { name: "Internal navigation", provider: "sites" },
  inventory: { name: "Page inventory", provider: "sites" },
  visibility: { name: "AI visibility", provider: "sites" },
  evidence: { name: "Claim evidence", provider: "sites" },
  search: { name: "Google Search", provider: "gsc" },
  google_ai: { name: "Google AI", provider: "gsc" },
  analytics: { name: "Acquisition", provider: "ga4" },
  bing_ai: { name: "Bing AI Performance", provider: "bing" },
  bing: { name: "Bing Webmaster", provider: "bing" },
  http: { name: "HTTP traffic", provider: "cloudflare" },
  crawl: { name: "AI crawlers", provider: "cloudflare" },
  referrals: { name: "AI referrals", provider: "cloudflare" },
  friction: { name: "Visitor friction", provider: "clarity" },
  speed: { name: "Mobile speed", provider: "pagespeed" },
  vitals: { name: "Core Web Vitals", provider: "pagespeed" },
  indexnow: { name: "IndexNow", provider: "indexnow" },
} as const;

export type Source = keyof typeof SOURCES;
export const MONITOR_DAYS: Partial<Record<Source, number>> = { search: 1, analytics: 1, bing: 1, indexnow: 7, speed: 7 };
export type Metrics = Record<string, number | null>;
export type DetailRow = Record<string, string | number | null>;
export const REVIEW_STATES = ["open", "planned", "in_progress", "done", "dismissed"] as const;
export type ReviewState = typeof REVIEW_STATES[number];

export interface ReportData {
  reporting?: { start_date: string; end_date: string; status: "no_data" | "data"; anchor?: string; as_of?: string; included_on?: string };
  period: string;
  coverage: string;
  metrics: Metrics;
  previous?: Metrics;
  series?: DetailRow[];
  tables?: Record<string, DetailRow[]>;
  findings?: Finding[];
}

export interface Summary extends Pick<ReportData, "reporting" | "period" | "coverage" | "metrics" | "previous"> {
  id: string;
  source: Source;
  captured_at: number;
  day: string;
}

export interface Opportunity extends Finding {
  source: Source;
  id: string;
  status: ReviewState;
  task_id?: string;
  revision: number;
  note: string;
}

export interface Brief {
  site_url: string;
  available: Source[];
  reports: Summary[];
  watches: Watch[];
  opportunities: Opportunity[];
  reviewed: number;
}

export interface RefreshResult {
  source: Source;
  report?: Summary;
  error?: string;
}

export interface Focus {
  priority: number;
  kind: "alert" | "opportunity" | "due" | "retry" | "review" | "baseline" | "current" | "experiment" | "approval" | "task";
  title: string;
  reason: string;
  page: string;
  next_read: string;
}

export interface PortfolioItem {
  site_url: string;
  name: string;
  properties: import("../sites/model").Properties;
  latest_report: number | null;
  reports: number;
  active: number;
  alerts: number;
  monitors: number;
  tasks: number;
  queue: import("../tasks/model").TaskCounts;
  approvals: number;
  experiments: number;
  due: Source[];
  failed: Source[];
  unreviewed: number;
  last_change: number | null;
  focus: Focus;
}

export interface Portfolio {
  sites: PortfolioItem[];
  next: string | null;
  totals: { tasks: number; approvals: number; alerts: number; experiments: number; due: number; active: number; unreviewed: number; failed: number };
  coverage: string;
}
