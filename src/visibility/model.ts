export interface Prompt {
  id: string;
  site_url: string;
  question: string;
  topic: string;
  market: string;
  language: string;
  intent: number;
  active: number;
  created_at: number;
  answers: number;
  last_run: number | null;
}

export const SENTIMENTS = ["positive", "neutral", "negative", "mixed"] as const;
export interface Association {
  brand: string;
  sentiment: typeof SENTIMENTS[number];
  attributes: string[];
  evidence: string;
}

export interface Review {
  additional_brands?: string[];
  recommendations: string[];
  associations: Association[];
  fact_issues: { fact: string; claim: string }[];
  note: string;
}

export interface Answer {
  needs_recheck?: boolean;
  id: string;
  prompt_id: string;
  question: string;
  topic: string;
  market: string;
  language: string;
  intent: number;
  engine: string;
  model: string;
  channel: string;
  observed_at: number;
  answer: string;
  citations: string[];
  searches: string[];
  followups: string[];
  mentions: string[];
  review: Review | null;
  revision: number;
}

export type Observation = Omit<Answer, "answer">;

export interface PublisherInput {
  url: string;
  effort: number;
  cost: number | null;
  note: string;
}

export const ENGINES = ["OpenAI", "Perplexity"] as const;
export type Engine = typeof ENGINES[number];

export interface EngineConfig {
  config_id: string;
  engine: Engine;
  model: string;
  daily_cap: number;
  used_today: number;
  updated_at: number;
}

export interface Approval {
  id: string;
  prompt_id: string;
  question: string;
  market: string;
  language: string;
  engine: Engine;
  model: string;
  max_runs: number;
  allow_agents: number;
  created_at: number;
  interval_hours: number;
  expires_at: number;
  attempts: number;
  last_at: number | null;
  revoked_at: number | null;
  available_at: number | null;
}

export interface Run {
  id: string;
  approval_id: string;
  engine: Engine;
  model: string;
  question: string;
  started_at: number;
  finished_at: number | null;
  status: "reserved" | "success" | "failed";
  answer_id: string | null;
  detail: string | null;
  origin: string;
}

export const TYPES = ["brand", "publisher", "attribute", "prompt", "engine"] as const;
type Kind = typeof TYPES[number];

export interface Node {
  type: Kind;
  name: string;
}

export interface Neighbor extends Node {
  count: number;
  examples: string[];
  recommendations: number;
  reviewed: number;
}
