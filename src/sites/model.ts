export type AccessMode = "site" | "review" | "direct";
export const PROVIDERS = ["gsc", "ga4", "bing", "cloudflare", "indexnow", "clarity"] as const;
export type Provider = typeof PROVIDERS[number];
export type Properties = Partial<Record<Provider, string>>;

export interface Profile {
  audience: string;
  offering: string;
  goal: string;
  market: string;
  topics: string[];
  competitors: string[];
  aliases: string[];
  facts: string[];
}

export interface SiteSummary {
  site_url: string;
  name: string;
  revision: number;
  created_at: number;
  updated_at: number;
}

export interface Site extends SiteSummary {
  profile: Profile;
  properties: Properties;
}

export const CHANGE_KINDS = ["deployment", "content", "technical", "campaign", "note"] as const;
export type ChangeKind = typeof CHANGE_KINDS[number];

export interface SiteChange {
  id: string;
  site_url: string;
  kind: ChangeKind;
  title: string;
  notes: string;
  urls: string[];
  occurred_at: number;
  recorded_at: number;
  external_id: string | null;
}
