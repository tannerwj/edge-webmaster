import type { Expectation, PageScope, PageSignals } from "../pages/model";
import type { Code } from "./rules";

export const STAGES = ["preview", "live"] as const;
export const RESULTS = ["hold", "review", "incomplete", "clear"] as const;
export type Outcome = typeof RESULTS[number];
export type Stage = typeof STAGES[number];

export interface Observation {
  url: string;
  status: number | null;
  noindex: boolean | null;
  robots_allowed: boolean | null;
  canonical: string | null;
  redirect: string | null;
  in_sitemap: boolean | null;
  has_title: boolean | null;
  schema_errors: number | null;
}

export interface Manifest {
  prefix: string;
  complete: boolean;
  pages: Observation[];
}

export interface Expected {
  url: string;
  expectation: Expectation;
  canonical: string;
  intent: number;
  revision: number;
}

export interface Checked {
  url: string;
  expected: Expected | null;
  observed: Observation | null;
  outcome: Outcome;
  issues: Code[];
  added: Code[];
  resolved: Code[];
  unverified: Code[];
  compared: boolean;
}

export interface CheckSummary {
  outcome: Outcome;
  pages: number;
  supplied: number;
  hold: number;
  review: number;
  incomplete: number;
  clear: number;
  missing: number;
  compared: number;
  added: number;
  resolved: number;
  unverified: number;
  not_retested: number;
}

export interface Release extends CheckSummary {
  id: string;
  site_url: string;
  external_id: string;
  label: string;
  prefix: string;
  stage: Stage;
  complete: boolean;
  baseline_id: string;
  change_id: string;
  observed_at: number;
  created_at: number;
}

export type ExposedPage = Checked & { metrics: PageSignals };

export interface ReleaseView {
  check: Release;
  results: ExposedPage[];
  guidance: Record<string, readonly string[]>;
  reports: PageScope["reports"];
  matched: number;
  next: number | null;
  coverage: string;
}
