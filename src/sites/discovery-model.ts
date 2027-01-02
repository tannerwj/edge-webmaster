import type { Operation } from "../actions/model";
import type { Provider } from "./model";

export interface Guidance {
  owner_action_required: boolean;
  reason: string;
  instructions: string;
  method?: string;
  path?: string;
  scopes?: string[];
  site_url?: string;
  account_id?: string;
  property_id?: string;
  measurement_id?: string;
  external_id?: string;
  dns?: {
    zone: "unchecked" | "unavailable" | "confirmed";
    records_read: "unchecked" | "unavailable" | "confirmed";
    write: "unverified";
    optional_method?: "gsc.publish_verification_txt";
  };
}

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
  setup?: Guidance;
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
  can_setup?: string[];
  setup_grants?: string[];
  can_submit?: Operation[];
  scope_note?: string;
  owner_setup?: Partial<Record<Provider, Guidance>>;
  site_url: string;
  missing_context: string[];
  coverage: { pages: number; prompts: number; answers: number; unreviewed: number; changes: number };
  can_link: boolean;
  can_collect: boolean;
  integrations: Integration[];
  next: { task: string; page: string; method: string | null }[];
}
