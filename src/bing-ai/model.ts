import type { DetailRow, Metrics } from "../signals/model";
import type { Finding } from "../signals/search";

export const KINDS = ["pages", "queries", "pairs", "daily"] as const;
export type Kind = typeof KINDS[number];
export const VIEWS = { pages: "Pages", queries: "Grounding queries", pairs: "Query and page pairs", daily: "Daily totals" };

export interface DateRange { start_date: string; end_date: string }
export type Row = DetailRow & { citations: number };
export type Tables = Partial<Record<Kind, Row[]>>;
export interface Import extends DateRange {
  id: string;
  kind: Kind;
  revision: number;
  imported_at: number;
  row_count: number;
}

export interface ExportPeriod extends DateRange {
  imports: Import[];
}
export interface BingAIReport {
  site_url: string;
  property: string;
  current: ExportPeriod;
  prior: ExportPeriod;
  metrics: Metrics;
  previous: Metrics;
  coverage: string;
  tables: Tables;
  counts: Partial<Record<Kind, number>>;
  findings: Finding[];
}
