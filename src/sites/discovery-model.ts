import type { Provider } from "./model";

export interface Match {
  provider: Provider;
  property: string;
  basis: "origin" | "domain" | "prefix" | "zone" | "parent" | "stream";
  evidence: string;
  suggested: boolean;
}

export interface Candidate {
  site_url: string;
  saved: boolean;
  matches: Match[];
}

export interface DiscoverySource {
  provider: Provider;
  status: "listed" | "scoped" | "unconfigured" | "unavailable" | "partial";
  message: string;
}

export interface Discovery {
  candidates: Candidate[];
  sources: DiscoverySource[];
  next: string | null;
  ga4_next: number | null;
  cloudflare_next: number | null;
  can_link: boolean;
}

export interface Integration {
  provider: Provider | "pagespeed";
  state: "connect" | "link" | "collect" | "observed";
  property: string | null;
  connection: string;
  sources: string[];
  collected: string[];
  last_collection: number | null;
  note: string;
}

export interface Readiness {
  site_url: string;
  missing_context: string[];
  coverage: { pages: number; prompts: number; answers: number; unreviewed: number; changes: number };
  can_link: boolean;
  can_collect: boolean;
  integrations: Integration[];
  next: { task: string; page: string; method: string | null }[];
}
