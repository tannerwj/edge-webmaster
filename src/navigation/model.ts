export const FILTERS = ["priorities","all","unreached","deep","required","unchecked"] as const;
export type Filter = typeof FILTERS[number];
export const CHANGES = ["add","remove","retire"] as const;
export type Edit = { action: typeof CHANGES[number]; from: string; to?: string };

export interface Stats {
  pages: number;
  links: number;
  reachable: number;
  unreached: number;
  high_intent_unreached: number;
  deep: number;
  required: number;
  unchecked: number;
  max_depth: number;
}

export interface LinkPage {
  url: string;
  title: string;
  topic: string;
  intent: number;
  revision: number;
  links_known: boolean;
  depth: number | null;
  incoming: number;
  outgoing: number;
  dependents: number;
  required_via: string | null;
}

export interface Route {
  page: LinkPage;
  path: string[];
  omitted: number;
  suggestions: { from: string; depth: number; reason: string }[];
  targets: string[];
  sources: string[];
  examples: string[];
}

export interface Scope {
  site_url: string;
  entry: string;
  version: string;
  coverage: string;
  oldest: number;
  newest: number;
  excluded_pages: number;
  excluded_links: number;
  total: number;
  next: number | null;
}

export interface LinkMap extends Scope {
  stats: Stats;
  pages: LinkPage[];
  route?: Route;
}

export type Outcome = "lost" | "farther" | "retired" | "reached" | "closer" | "dependency";
export interface Impact {
  url: string;
  intent: number;
  outcome: Outcome;
  before: number | null;
  after: number | null;
  dependents_before: number;
  dependents_after: number;
  required_before: string | null;
  required_after: string | null;
}

export interface Simulation extends Scope {
  before: Stats;
  after: Stats;
  outcomes: Record<Outcome,number>;
  changes: Edit[];
  affected: Impact[];
  route?: Route;
}
