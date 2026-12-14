export interface Target {
  engine: string;
  model: string;
  channel: "import" | "api";
}

export interface StudySpec {
  title: string;
  brand: string;
  competitors: string[];
  aliases: string[];
  prompt_ids: string[];
  targets: Target[];
  target_runs: number;
  minimum_days: number;
}

export interface Study extends StudySpec {
  id: string;
  site_url: string;
  created_at: number;
}

export interface Window {
  start_date: string;
  end_date: string;
  days: number;
}

export interface Range {
  current: Window;
  previous: Window;
  today: string;
}

export interface CountRow {
  prompt_id: string;
  target: number;
  observations: number;
  reviewed: number;
  recheck: number;
  recommendations: number;
  cited: number;
  days: number;
  today: number;
  last_at: number | null;
  review_id: string | null;
}

export interface Question {
  id: string;
  question: string;
  market: string;
  language: string;
  topic: string;
  active: number;
  intent: number;
}

export const STATES = ["review", "collect", "wait", "paused", "complete", "closed"] as const;
export type State = typeof STATES[number];

export interface Cell extends CountRow {
  question: Question;
  remaining: number;
  remaining_days: number;
  suggested_today: number;
  state: State;
}

export interface StudyPreview {
  study: Study;
  dates: Range;
  profile_changed: boolean;
}

export interface Plan extends StudyPreview {
  cells: Cell[];
  next: number | null;
  total: number;
  counts: Record<State, number>;
  totals: { cells: number; target: number; observations: number; remaining: number; sampled: number; complete: number;
    reviewed: number; recheck: number; pending: number; suggested_today: number };
  notes: string[];
}

export interface Rates {
  mention_rate: number;
  recommendation_rate: number;
  first_rate: number;
  mean_rank: number | null;
  share: number | null;
  positive_rate: number | null;
  tagged: number;
  recommended: number;
  rank_groups: number;
  share_groups: number;
  sentiment_groups: number;
}

export interface Board {
  groups: number;
  answers: number;
  citation_rate: number | null;
  brands: { name: string; metrics: Rates }[];
}

export interface Comparison extends StudyPreview {
  current: Board;
  previous: Board;
  paired: { current: Board; previous: Board };
  expected: number;
  notes: string[];
}
