export const GOALS = ["missed","not_chosen","all"] as const;
export type Goal = typeof GOALS[number];

export interface Limits {
  goal: Goal;
  competitor: string;
  min_intent: number;
  min_days: number;
  max_sources: number;
  max_effort: number;
  max_cost: number | null;
  one_per_host: boolean;
  exclude_hosts: string[];
}

export interface AnswerPoint {
  id: string;
  prompt_id: string;
  question: string;
  engine: string;
  model: string;
  channel: string;
  intent: number;
  observed_at: number;
  citations: string[];
  choices: string[] | null;
  current: boolean;
}

export interface Weighted extends AnswerPoint { weight: number }

export interface Candidate {
  url: string;
  host: string;
  rows: number[];
  effort: number;
  estimated: boolean;
  cost: number | null;
  weight: number;
  days: number;
}

export interface Choice {
  url: string;
  host: string;
  effort: number;
  estimated: boolean;
  cost: number | null;
  days: number;
  citations: number;
  questions: number;
  new_answers: number;
  new_questions: number;
  added_share: number;
  cumulative_share: number;
  recommendations: { name: string; answers:number }[];
  examples: { id: string; prompt_id: string; question: string; engine: string }[];
}

export interface SourcePlan {
  site_url: string;
  limits: Limits;
  sample: { total: number; eligible: number; unreviewed: number; recheck: number; groups: number;
    questions: number; matched: number; without_external: number; matched_questions: number };
  pool: { external: number; host_excluded: number; too_few_days: number; missing_cost: number;
    over_limit: number; eligible:number; unknown_examples:string[] };
  selected: Choice[];
  totals: { effort: number; estimated_effort: number; known_cost:number; unknown_cost:number;
    covered: number; questions: number; share: number|null; overlap:number };
  uncovered: { prompt_id:string; question:string; answers:number; example:string; weight_share:number }[];
  strategy: "exact" | "greedy";
  limited: string[];
  methodology: string;
}
