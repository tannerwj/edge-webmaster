export const RELATIONS = ["owned", "independent", "affiliated", "unknown"] as const;
export const FINDINGS = ["supports", "contradicts", "unclear", "unavailable"] as const;

export interface SourceCheck {
  id: string;
  fact: string;
  url: string;
  revision: number;
  checked_at: number;
  recorded_at: number;
  relation: typeof RELATIONS[number];
  publisher: string;
  finding: typeof FINDINGS[number];
  excerpt: string;
  note: string;
  origin: string;
}

export interface Claim {
  fact: string;
  checked_urls: number;
  owned_support: number;
  independent_publishers: number;
  distinct_excerpts: number;
  conflicts: number;
  stale: number;
  latest: number | null;
  flagged_answers: number;
  example_id: string | null;
}

export interface EvidenceReport {
  claims: Claim[];
  as_of: number;
  freshness_days: number;
  methodology: string;
}
