import type { Properties, SubmissionAccess } from "../sites/model";

export const OPERATIONS = {
  gsc_submit_sitemap: { provider: "gsc", label: "Send sitemap to Google", sitemap: true },
  bing_submit_sitemap: { provider: "bing", label: "Send sitemap to Bing", sitemap: true },
  bing_submit_urls: { provider: "bing", label: "Send changed URLs to Bing", sitemap: false },
  indexnow_submit_urls: { provider: "indexnow", label: "Notify IndexNow", sitemap: false },
} as const;
export type Operation = keyof typeof OPERATIONS;

export function permittedSubmissions(level?: SubmissionAccess, links?: Properties) {
  return (Object.keys(OPERATIONS) as Operation[]).filter(key => {
    const { provider, sitemap } = OPERATIONS[key];
    return (level === "all" || (level === "sitemaps" && sitemap)) && (!links || links[provider]);
  });
}

export type Service = (typeof OPERATIONS)[Operation]["provider"];
export const STATES = ["pending", "sending", "succeeded", "uncertain", "expired", "rejected", "withdrawn", "stale", "confirmed", "dismissed"] as const;
export type ActionStatus = (typeof STATES)[number];

export interface Target {
  site_url: string;
  site_revision: number;
  property: string;
  provider: Service;
  operation: Operation;
  urls: string[];
}
export interface Proposal extends Target {
  reason: string;
  change_id: string | null;
  external_id: string;
}
export interface Action extends Proposal {
  id: string;
  requested_by: string;
  created_at: number;
  updated_at: number;
  expires_at: number;
  status: ActionStatus;
  digest: string;
  decision: string;
  receipt: string;
  own: boolean;
}
export interface Summary extends Omit<Action, "urls" | "reason"> {
  count: number;
  first_url: string;
}
export interface Queue { actions: Summary[]; next: number | null; now: number }
