export const KINDS = ["urlset","index"] as const;
export type Kind = typeof KINDS[number];
export const VIEWS = ["issues","all","untracked","missing","added","removed","changed","listed"] as const;
export type View = typeof VIEWS[number];
export const FLAGS = {
  invalid_date:"Invalid lastmod",
  future:"Future lastmod",
  older:"Earlier than recorded edit",
  duplicate:"Repeated URL",
  different_dates:"Conflicting dates",
  missing:"Missing from complete list",
  untracked:"Outside inventory",
  excluded:"Expected exclusion",
  different_canonical:"Different canonical",
  missing_child:"Child file not checked",
  nested_index:"Child is another index",
  self:"Lists itself",
} as const;
export type Flag = keyof typeof FLAGS;
export type Entry = { url:string; lastmod?:string };
export interface FileSpec {
  sitemap_url:string;
  kind:Kind;
  complete:boolean;
  directory:string;
  entries:Entry[];
}
export interface Saved extends Omit<FileSpec,"entries"> {
  revision:number;
  recorded_at:number;
  total:number;
  digest:string;
}
export interface Expected {
  url:string;
  expectation:string;
  canonical:string;
  modified_at:number|null;
  revision:number;
}
export interface Detail extends Entry {
  occurrences:number;
  flags:Flag[];
  expectation?:string;
  canonical?:string;
  modified_at?:number|null;
  change:"added"|"removed"|"changed"|"same"|null;
}
export interface Summary {
  unique:number;
  duplicates:number;
  untracked:number;
  missing:number|null;
  conflicts:number;
  date_issues:number;
  child_issues:number;
  issues:number;
  added:number|null;
  removed:number|null;
  changed:number|null;
}
export interface Review {
  site_url:string;
  file:Saved;
  preview:boolean;
  previous:number|null;
  summary:Summary;
  coverage:string;
  view:View;
  rows:Detail[];
  total:number;
  next:number|null;
}
export interface Remote {
  provider:"gsc"|"bing";
  url:string;
  state:string;
  submitted:number|null;
  last_read:number|null;
  count:number|null;
  warnings:number|null;
  errors:number|null;
  index:boolean|null;
}
export interface Status {
  provider:Remote["provider"];
  rows:Remote[];
  error?:string;
  more?:boolean;
}
