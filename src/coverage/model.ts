import type { Prompt } from "../visibility/model";

export const STATES = ["unmapped","candidate","needs_proof","supported","recheck"] as const;
export type State = typeof STATES[number];
export const STATE_NAMES: Record<State,string> = {
  unmapped: "No match", candidate: "Review matches", needs_proof: "Needs evidence", supported: "Evidence selected", recheck: "Recheck",
};

export type Question = Pick<Prompt,"id" | "question" | "topic" | "intent" | "market" | "language" | "active">;

export interface Page {
  url: string;
  title: string;
  topic: string;
  expectation: string;
  canonical: string;
  revision: number;
  proof_count: number;
}

export interface Target {
  prompt_id: string;
  url: string | null;
  page_revision: number | null;
  proof_index: number | null;
  note: string;
  updated_at: number;
  revision: number;
}

export interface Selection {
  url: string;
  title: string;
  revision: number | null;
  proof_count: number;
  overlap: string[];
  same_topic: boolean;
  citations: number;
  queries: number;
  google: { clicks: number; impressions: number } | null;
  bing: number | null;
  traffic: { sessions: number; key_events: number } | null;
}

export interface Trace {
  id: string;
  prompt_id: string;
  observed_at: number;
  engine: string;
  model: string;
  channel: string;
  current: number;
  choices: string[] | null;
  citations: string[];
  searches: string[];
  followups: string[];
}

export interface Branch {
  term: string;
  searches: number;
  followups: number;
  answers: number;
  days: number;
  engines: number;
  examples: string[];
  url_count: number;
  urls: string[];
  bing: number | null;
}

export interface Scorecard {
  answers: number;
  days: number;
  engines: number;
  reviewed: number;
  reclassify: number;
  recommended: number;
  first: number;
  citations: number;
  competitor_only: number;
  cited_but_lost: number;
  competitor: string;
  rival_example: string;
  next_review: string;
}

export interface SummaryRow extends Question {
  state: State;
  priority: number;
  action: string;
  stats: Scorecard;
  branch_count: number;
  recurring: number;
  matched_queries: number;
  candidates: number;
  url: string;
  target_revision: number;
}

export interface Scope {
  since: number;
  until: number;
  sources: { source: string; period: string; captured_at: number }[];
  limited: string[];
  methodology: string;
}

export interface Coverage extends Scope {
  total: number;
  matched: number;
  totals: Record<State,number>;
  questions: SummaryRow[];
  next: number | null;
}

export interface Brief extends Scope {
  item: SummaryRow;
  target: Target | null;
  proof: string | null;
  ranking: Record<string,number>;
  pages: Selection[];
  branches: Branch[];
  next: number | null;
}

export interface PageTarget {
  prompt_id: string;
  question: string;
  active: number;
  state: State;
}
