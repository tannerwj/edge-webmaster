import type { ByBot, Counters, Format } from "./aggregate";
import type { Finding } from "../signals/search";
export interface Header {
  day:string;
  format:Format;
  revision:number;
  digest:string;
  complete:boolean;
  imported_at:number;
  totals:Counters;
}
export type Page=Counters & { page:string };
export interface Logged extends Header {
  agents:ByBot[];
  pages:Page[];
}
export interface Analysis {
  site_url:string;
  current:Logged;
  previous:Header|null;
  coverage:string;
  findings:Finding[];
  next:number|null;
  total:number;
}
export interface ScopePage {
  site_url:string;
  version:string;
  paths:string[];
  next:number|null;
  limited:boolean;
  total:number;
}
