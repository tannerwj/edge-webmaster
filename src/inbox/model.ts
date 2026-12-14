import type { AccessMode } from "../sites/model";
import type { Workflow } from "../workflows";
import type { Source } from "../signals/model";

export const LANES=["all","agent","owner","mine"] as const;
export type Lane=typeof LANES[number];
export const KINDS=["claim","task","approval","decision","experiment","alert","failure","collection","finding","answers","evidence","setup"] as const;
export type Kind=typeof KINDS[number];
export const NAMES:Record<Kind,string>={
  claim:"My claims",task:"Ready tasks",approval:"Submissions",decision:"Task decisions",experiment:"Experiments",
  alert:"Alerts",failure:"Failed reports",collection:"Due reports",finding:"Findings",answers:"Answer reviews",
  evidence:"Evidence checks",setup:"Setup",
};

export interface Entry {
  id:string;
  name:string;
  site_url:string;
  kind:Kind;
  lane:"agent"|"owner";
  priority:number;
  title:string;
  reason:string;
  path:string;
  read:{method:string;name:string;arguments:Record<string,unknown>};
  playbook:Workflow;
  source?:Source;
  reference?:string;
  as_of?:number;
  lease_until?:number;
}
export interface Inbox {
  access:{scope:"read"|"write";mode:AccessMode;can_link:boolean};
  scanned:number;
  sites:string[];
  counts:Record<Lane,number>;
  total:number;
  items:Entry[];
  version:string;
  next:number|null;
  next_after:string|null;
  now:number;
  setup?:{steps:string[];path:string};
  coverage:string;
}
