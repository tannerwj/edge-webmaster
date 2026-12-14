import type { Detail, Entry, Expected, FileSpec, Flag, Summary, View } from "./model";
import { dateValue } from "./validate";

function byUrl(entries: Entry[]) {
  const map = new Map<string,string[]>();
  for (const item of entries) {
    const values = map.get(item.url) ?? [];
    values.push(item.lastmod ?? "");
    map.set(item.url,values);
  }
  return map;
}

function dateFlags(raw:string, now:number, expected?:Expected): Flag[] {
  if (!raw) return [];
  const time = dateValue(raw);
  if (time==null) return ["invalid_date"];
  if (time>now+300) return ["future"];
  const end = raw.length===10 ? time+86399 : time;
  return expected?.modified_at && expected.modified_at>end ? ["older"] : [];
}

function checks(file:FileSpec, url:string, saved?:Expected): Flag[] {
  if (file.sitemap_url===url) return ["self"];
  if (file.kind==="index") {
    if (!saved) return ["missing_child"];
    return saved.expectation==="index" ? ["nested_index"] : [];
  }
  if (!saved) return ["untracked"];
  if (saved.expectation!=="index") return ["excluded"];
  return saved.canonical && saved.canonical!==url ? ["different_canonical"] : [];
}

function reviewRow(file:FileSpec, url:string, dates:string[], old:Map<string,string[]>|undefined, now:number, page?:Expected): Detail {
  const flags = new Set(checks(file,url,page));
  if (dates.length>1) flags.add("duplicate");
  if (new Set(dates).size>1) flags.add("different_dates");
  for (const raw of dates) for (const issue of dateFlags(raw,now,page)) flags.add(issue);
  const before = old?.get(url);
  const changed = before && JSON.stringify([...before].sort())!==JSON.stringify([...dates].sort());
  return {
    url, lastmod:dates[0] || undefined, occurrences:dates.length, flags:[...flags],
    change:!old ? null : !before ? "added" : changed ? "changed" : "same",
    expectation:page?.expectation,canonical:page?.canonical || undefined,modified_at:page?.modified_at,
  };
}

const excluded: Flag[] = ["excluded","different_canonical","self"];
const dated: Flag[] = ["invalid_date","future","older","different_dates"];

function summarize(rows:Detail[], file:FileSpec, prior:boolean): Summary {
  const count = (...flags:Flag[])=>rows.filter(row=>row.flags.some(f=>flags.includes(f))).length;
  const change = (value:string)=>prior ? rows.filter(row=>row.change===value).length : null;
  return {
    unique:rows.filter(r=>r.occurrences).length,duplicates:rows.reduce((n,r)=>n+Math.max(0,r.occurrences-1),0),
    untracked:count("untracked"),missing:file.complete ? count("missing") : null,conflicts:count(...excluded),
    date_issues:count(...dated),child_issues:count("missing_child","nested_index"),issues:rows.filter(r=>r.flags.length).length,
    added:change("added"),removed:change("removed"),changed:change("changed"),
  };
}

function priority(row:Detail) {
  if (row.flags.some(f=>excluded.includes(f))) return 5;
  if (row.flags.includes("missing")) return 4;
  if (row.flags.some(f=>dated.includes(f))) return 3;
  if (row.flags.length) return 2;
  return row.change && row.change!=="same" ? 1 : 0;
}

function omitted(pages:Expected[], current:Map<string,string[]>, prior?:Map<string,string[]>) {
  const rows = new Map<string,Detail>();
  for (const page of pages) {
    if (current.has(page.url) || page.expectation!=="index" || (page.canonical && page.canonical!==page.url)) continue;
    rows.set(page.url,{ url:page.url,occurrences:0,flags:["missing"],change:null,expectation:"index",modified_at:page.modified_at });
  }
  for (const [url,dates] of prior ?? []) {
    if (current.has(url)) continue;
    const row = rows.get(url) ?? { url,occurrences:0,flags:[],change:null };
    rows.set(url,{...row,change:"removed",lastmod:dates[0] || undefined});
  }
  return [...rows.values()];
}

export function reconcile(file:FileSpec, pages:Expected[], prior:Entry[]|undefined, now:number) {
  const current = byUrl(file.entries);
  const previous = prior ? byUrl(prior) : undefined;
  const expected = new Map(pages.map(p=>[p.url,p]));
  const rows = Array.from(current,([url,dates])=>reviewRow(file,url,dates,previous,now,expected.get(url)));
  rows.push(...omitted(file.complete ? pages : [],current,previous));
  rows.sort((a,b)=>priority(b)-priority(a) || a.url.localeCompare(b.url));
  return { summary:summarize(rows,file,!!prior),rows };
}

export function visible(row: Detail, view:View) {
  switch (view) {
    case "all": return true;
    case "issues": return row.flags.length>0;
    case "untracked": return row.flags.includes("untracked");
    case "listed": return row.occurrences>0;
    case "missing": return row.flags.includes("missing");
    default: return row.change===view;
  }
}
