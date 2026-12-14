import type { Source } from "../signals/model";

export const TASK_STATES = ["open", "claimed", "blocked", "review", "done", "cancelled"] as const;
export type TaskState = typeof TASK_STATES[number];
export const TASK_VIEWS = ["active", "ready", "mine", "all", ...TASK_STATES] as const;
export const WORK_UPDATES = ["renew", "release", "block", "submit"] as const;
export const DECISIONS = ["accept", "reopen", "cancel"] as const;
export type TaskEventName = typeof WORK_UPDATES[number] | typeof DECISIONS[number] | "create" | "claim";

export interface TaskEvent {
  revision: number;
  event: TaskEventName;
  state: TaskState;
  actor_name: string;
  updated_at: number;
  lease_until: number;
  note: string;
  evidence: string;
  change_id: string;
}

export interface TaskSummary {
  id: string;
  site_url: string;
  title: string;
  url: string;
  finding_id: string;
  source: Source | "";
  state: TaskState;
  priority: number;
  revision: number;
  origin: "owner" | "agent";
  created_by: string;
  created_at: number;
  updated_at: number;
  actor_name: string;
  lease_until: number;
  expired: boolean;
  own: boolean;
  ready: boolean;
  linked: boolean;
}

export interface Task extends TaskSummary {
  external_id: string;
  request: string;
  acceptance: string;
  history: TaskEvent[];
  next_before: number | null;
}

export interface TaskCounts {
  ready: number;
  claimed: number;
  blocked: number;
  review: number;
  active: number;
}

export interface TaskList {
  tasks: TaskSummary[];
  totals: TaskCounts;
  now: number;
  next: number | null;
  guidance: string;
}
