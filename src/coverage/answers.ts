import type { Branch, Scorecard, Trace } from "./model";
import type { Matches } from "./matches";
import { normalized } from "./matches";
import { eligibleUrl } from "./targets";

interface Use {
  term: string;
  searches: number;
  followups: number;
  answers: number;
  examples: string[];
  days: Set<number>;
  engines: Set<string>;
}

function use(list: Map<string,Use>, row: Trace) {
  const seen = new Set<string>();
  for (const kind of ["searches","followups"] as const) {
    const counted = new Set<string>();
    for (const term of row[kind]) {
      const key = normalized(term);
      if (!key || counted.has(key)) continue;
      counted.add(key);
      if (list.size >= 5001 && !list.has(key)) continue;
      const item: Use = list.get(key) ?? { term, searches: 0, followups: 0, answers: 0, examples: [], days: new Set(), engines: new Set() };
      item[kind]++;
      if (!seen.has(key)) {
        item.answers++;
        if (item.examples.length < 3) item.examples.push(row.id);
        item.days.add(Math.floor(row.observed_at / 86400));
        item.engines.add(row.engine);
        seen.add(key);
      }
      list.set(key,item);
    }
  }
}

export function fanout(rows: Trace[]) {
  const list = new Map<string,Use>();
  for (const row of rows) use(list,row);
  const limited = list.size > 5000;
  if (limited) list.delete([...list.keys()][5000]!);
  let recurring = 0;
  for (const item of list.values()) if (item.days.size > 1) recurring++;
  return { list, recurring, limited };
}

export function branches(list: Map<string,Use>, matches: Matches): Branch[] {
  return Array.from(list, ([key,{ days,engines,...info }]) => {
    const urls = [...new Set((matches.pairs.get(key) ?? []).map(q => q.url))];
    return { ...info, days: days.size, engines: engines.size, url_count: urls.length, urls: urls.slice(0,3), bing: matches.queries.get(key) ?? null };
  }).sort((a,b) => b.days - a.days || b.engines - a.engines || b.answers - a.answers || a.term.localeCompare(b.term));
}

function review(stats: Scorecard, rivals: Map<string,number>, row: Trace, brand: string, cited: boolean) {
  if (!row.current) stats.reclassify++;
  if (!row.current || !row.choices) {
    stats.next_review ||= row.id;
    return;
  }
  stats.reviewed++;
  if (row.choices.includes(brand)) {
    stats.recommended++;
    if (row.choices[0] === brand) stats.first++;
  } else if (row.choices.length) {
    stats.competitor_only++;
    if (cited) stats.cited_but_lost++;
    for (const name of row.choices) rivals.set(name,(rivals.get(name) ?? 0) + 1);
  }
}

export function outcomes(rows: Trace[], root: string, brand: string) {
  const stats: Scorecard = { answers: rows.length, days: new Set(rows.map(row => Math.floor(row.observed_at / 86400))).size,
    engines: new Set(rows.map(r => r.engine)).size, reviewed: 0, reclassify: 0, recommended: 0, first: 0,
    citations: 0, competitor_only: 0, cited_but_lost: 0, competitor: "", rival_example: "", next_review: "" };
  const rivals = new Map<string,number>();
  const citations = new Map<string,number>();
  for (const row of rows) {
    const own = new Set(row.citations.filter(url => eligibleUrl(url,root)));
    if (own.size) stats.citations++;
    for (const url of own) citations.set(url,(citations.get(url) ?? 0) + 1);
    review(stats,rivals,row,brand,own.size > 0);
  }
  const top = [...rivals].sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0]))[0];
  if (top) {
    stats.competitor = top[0];
    stats.rival_example = rows.find(row => row.current && row.choices?.includes(top[0]) && !row.choices.includes(brand))?.id ?? "";
  }
  return { stats, citations };
}
