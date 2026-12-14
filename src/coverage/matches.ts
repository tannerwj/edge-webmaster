import type { DetailRow } from "../signals/model";
import type { Page, Question, Selection } from "./model";
import { eligibleUrl, publishable } from "./targets";

export interface Matches {
  pairs: Map<string, { url: string; row: DetailRow; from: "google" | "bing" }[]>;
  queries: Map<string,number>;
  traffic: Map<string,NonNullable<Selection["traffic"]>>;
}

export function normalized(value: string) {
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g," ");
}

const common = new Set("and are can for from has how into its more most should than that the their there this what when where which who why with would you your".split(" "));

function words(text: string) {
  const tokens = normalized(text).match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return new Set(tokens.filter(t => !common.has(t)));
}

function add(map: Map<string,string[]>, label: string, url: string) {
  if (!label) return;
  const values = map.get(label) ?? [];
  values.push(url);
  map.set(label,values);
}

export function pageIndex(root: string, pages: Page[]) {
  const topics = new Map<string,string[]>();
  const terms = new Map<string,string[]>();
  const inventory = new Map<string,Page>();
  for (const page of pages) {
    if (!eligibleUrl(page.url,root)) continue;
    inventory.set(page.url,page);
    if (!publishable(page)) continue;
    add(topics,normalized(page.topic),page.url);
    for (const term of words(page.title + " " + page.topic)) add(terms,term,page.url);
  }
  return { topics, terms, inventory };
}

type Index = ReturnType<typeof pageIndex>;

function textMatches(q: Question, index: Index) {
  const overlap = new Map<string,string[]>();
  const tokens = words(q.question + " " + q.topic);
  for (const token of tokens) {
    for (const url of index.terms.get(token) ?? []) add(overlap,url,token);
  }
  const exact = new Set(index.topics.get(normalized(q.topic)) ?? []);
  const urls = new Set(exact);
  for (const [url,shared] of overlap) {
    if (shared.length >= 2 && shared.length >= Math.min(4,Math.ceil(tokens.size / 3))) urls.add(url);
  }
  return { urls, overlap, exact };
}

function linkRows(queryKeys: Set<string>, matches: Matches) {
  const links = new Map<string,Pick<Selection,"google" | "bing" | "queries">>();
  let count = 0;
  for (const key of queryKeys) {
    const rows = matches.pairs.get(key) ?? [];
    if (rows.length || matches.queries.has(key)) count++;
    const seen = new Set<string>();
    for (const { url,row,from } of rows) {
      const item = links.get(url) ?? { google: null, bing: null, queries: 0 };
      if (from === "bing") item.bing = (item.bing ?? 0) + Number(row.citations);
      else {
        item.google ??= { clicks: 0, impressions: 0 };
        item.google.clicks += Number(row.clicks);
        item.google.impressions += Number(row.impressions);
      }
      if (!seen.has(url)) item.queries++;
      seen.add(url);
      links.set(url,item);
    }
  }
  return { links, count };
}

function support(p: Selection) {
  return (p.citations ? 100 : 0) + Math.min(20,p.citations) + (p.queries ? 40 : 0) + Math.min(15,p.queries) +
    Number(p.same_topic) * 10 + p.overlap.length;
}

export function suggestions(q: Question, index: Index, matches: Matches, terms: string[], citations: Map<string,number>, assigned?: Page) {
  const { urls, overlap, exact } = textMatches(q, index);
  const { links, count } = linkRows(new Set([normalized(q.question), ...terms]),matches);
  for (const url of links.keys()) urls.add(url);
  for (const url of citations.keys()) urls.add(url);
  if (assigned) urls.add(assigned.url);
  const pages: Selection[] = [];
  for (const url of urls) {
    const tracked = assigned?.url === url ? assigned : index.inventory.get(url);
    if (tracked && !publishable(tracked)) continue;
    const link = links.get(url);
    pages.push({ url,title: tracked?.title ?? "",revision: tracked?.revision ?? null,proof_count: tracked?.proof_count ?? 0,
      overlap: (overlap.get(url) ?? []).slice(0,6),same_topic: exact.has(url),citations: citations.get(url) ?? 0,
      queries: link?.queries ?? 0,google: link?.google ?? null,bing: link?.bing ?? null,traffic: matches.traffic.get(url) ?? null });
  }
  pages.sort((a,b) => Number(b.url === assigned?.url) - Number(a.url === assigned?.url) ||
    support(b) - support(a) || a.url.localeCompare(b.url));
  return { count, pages };
}
