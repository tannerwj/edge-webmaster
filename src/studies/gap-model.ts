import type { Question,Range,Target } from "./model";

export const GAP_VIEWS=["all","lost","cited","mixed","sensitive","decline","gain"] as const;
export type GapView=typeof GAP_VIEWS[number];
export interface Limits { low:number; high:number }
export interface Observed {
  samples:number;
  days:number;
  recommended:number;
  recommendation_rate:number;
  days_recommended:number;
  both:number;
  cited_only:number;
  chosen_only:number;
  neither:number;
  cited_but_lost:number;
  days_lost:number;
  leaders:{name:string;answers:number;days:number;answer_id:string}[];
  example_id:string;
  chosen_id:string|null;
  without_day:Limits|null;
}

export interface Gap {
  question:Question;
  target:Target;
  current:Observed;
  previous:Observed|null;
  change:number|null;
  change_without_day:Limits|null;
  sensitive:boolean|null;
}

export interface GapReport {
  site_url:string;
  study_id:string;
  brand:string;
  profile_changed:boolean;
  dates:Range;
  expected:number;
  included:number;
  paired:number;
  counts:Record<GapView,number>;
  total:number;
  next:number|null;
  items:Gap[];
  notes:string[];
}
