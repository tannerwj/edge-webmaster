export interface Patch {
  url: string;
  title?: string;
  content_hash?: string;
  modified_at?: number;
  links?: string[];
}
export interface Batch {
  site_url: string;
  label: string;
  observed_at: number;
  add_new: boolean;
  pages: Patch[];
}
export interface Current {
  url: string;
  title: string;
  content_hash: string;
  modified_at: number|null;
  revision: number;
  expectation: string;
  evidence_count: number;
  targets: number;
  observed_at: number;
  links_known: number;
  link_count: number;
  links: string[];
}
export const ISSUES = {
  older: "There is already a newer observation. Check the latest build.",
  regression: "The supplied modification date predates the recorded edit.",
  links: "Existing links include unsupported or private URLs. Omit links and review the stored page.",
  retired: "This page is marked gone or redirected. Review its indexing goal first.",
} as const;
export type Issue = keyof typeof ISSUES;
export const STATES = ["blocked","update","add","skip","unchanged"] as const;
export type State = typeof STATES[number];
type Change<T> = { before:T|null; after:T };
export interface Difference {
  url:string;
  revision:number;
  state:State;
  issues:Issue[];
  title?:Change<string>;
  content_hash?:Change<string>;
  modified_at?:Change<number>;
  links?:Change<number> & {added:number; removed:number; added_examples:string[]; removed_examples:string[]};
  evidence_count:number;
  targets:number;
}
export type Stats = Record<State, number> & { links_added:number; links_removed:number; evidence_pages:number; targets:number };
export interface Run {
  site_url:string;
  label:string;
  observed_at:number;
  digest:string;
  summary:Stats;
}
export interface Receipt extends Run {
  id:string;
  applied_at:number;
}
export interface Details {
  rows: Difference[];
  total:number;
  next:number|null;
  coverage:string;
}
