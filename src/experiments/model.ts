export const METRICS = {
  search: ["clicks", "impressions", "ctr"],
  google_ai: ["clicks", "impressions", "ctr"],
  analytics: ["sessions", "key_events"],
  visibility: ["mention_rate", "citation_rate", "recommendation_rate", "first_rate", "share", "positive_rate"],
} as const;

export type MeasureSource = keyof typeof METRICS;
export const METRIC_SOURCES = Object.keys(METRICS) as MeasureSource[];
export const DECISIONS = ["keep", "iterate", "revert", "stop"] as const;
export interface Plan {
  title: string;
  hypothesis: string;
  source: MeasureSource;
  metric: string;
  direction: "increase" | "decrease";
  minimum_change: number;
  days: number;
  time_zone: string;
  url: string;
  control_url: string;
  filters: { prompt_id?: string; topic?: string; engine?: string; model?: string; market?: string; channel?: string };
  brand: string;
}

export interface Period { start_date: string; end_date: string }
export interface Windows {
  launch_day: string;
  due_on: string;
  before: Period;
  after: Period;
  retrospective: boolean;
}

export interface Sample {
  value: number | null;
  denominator: number | null;
  observations: number;
  days: number;
}

export interface Pair {
  before: Sample;
  after: Sample;
}

export interface Measurement {
  primary: Pair;
  control?: Pair;
  matched?: number;
  excluded?: number;
  warnings: string[];
}

export interface Outcome extends Measurement {
  change: number | null;
  control_change: number | null;
  net_change: number | null;
  verdict: "target_met" | "below_target" | "inconclusive";
  other_changes: number;
  measured_at: number;
}

export interface Experiment {
  id: string;
  site_url: string;
  plan: Plan;
  revision: number;
  created_at: number;
  updated_at: number;
  change_id: string | null;
  change_title: string | null;
  windows: Windows | null;
  decision: typeof DECISIONS[number] | null;
  note: string;
  latest: Outcome | null;
  state: "planned" | "waiting" | "due" | "measured" | "closed";
}

export function points(metric: string) {
  return metric.endsWith("_rate") || metric === "share" || metric === "ctr";
}
