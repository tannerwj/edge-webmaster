import { operation, database, sha256Hex, fail, type Steps } from "../effects/program";
import type { ToolCtx } from "../registry";
import { sitePage, textField } from "../sites/validate";
import { OpError } from "../util";

export interface Vertex {
  id: number;
  url: string;
  title: string;
  topic: string;
  intent: number;
  links_known: number;
  observed_at: number;
  revision: number;
  outgoing: number;
}

export interface Inventory {
  site: string;
  entry: string;
  pages: Vertex[];
  edges: number[][];
  lookup: Map<string,number>;
  root: number;
  version: string;
  excluded: number;
}

export function address(value: unknown, site: string) {
  const url = textField(value,"Page",700,true);
  if (url.startsWith("//") || /[?#@]|%40/i.test(url)) throw new OpError("Use a public path or HTTPS URL without a query or fragment.");
  return sitePage(url.startsWith("/") ? new URL(url,site).href : url,site);
}

const eligible = `p.expectation='index' AND (p.canonical='' OR p.canonical=p.url)
  AND length(p.url)<=700 AND p.url NOT GLOB '*[?#@]*' AND instr(p.url,'%40')=0
  AND substr(p.url,length(?1)+1,1)<>'/'`;

const load = operation(function* (ctx: ToolCtx, site: string, entry: string) {
  const query = (sql: string) => ctx.env.DB.prepare(sql).bind(site,entry);
  const scope = "p.site_url=?1 AND substr(p.url,1,length(?2))=?2";
  // Keep chosen sources first so SQLite probes the (site, source, target) index for each page.
  const data = yield* database(() => ctx.env.DB.batch<{ n: number } | Vertex | { src:number; dst:number }>([
    query(`SELECT p.rowid AS id,p.url,p.title,p.topic,p.intent,p.links_known,p.observed_at,p.revision,
      (SELECT count(*) FROM site_page_links l WHERE l.site_url=?1 AND l.source_url=p.url) AS outgoing
      FROM site_pages p WHERE ${scope} AND ${eligible} ORDER BY p.url LIMIT 1501`),
    query(`WITH chosen AS (SELECT p.rowid AS id,p.url FROM site_pages p WHERE ${scope} AND ${eligible} LIMIT 1501)
      SELECT a.id AS src,b.id AS dst FROM chosen a CROSS JOIN site_page_links l ON l.source_url=a.url AND l.site_url=?1
      CROSS JOIN chosen b ON b.url=l.target_url LIMIT 25001`),
    query(`SELECT count(*) AS n FROM site_pages p WHERE ${scope}`),
  ]));
  const pages = data[0]!.results as Vertex[];
  const links = data[1]!.results as { src: number; dst: number }[];
  if (pages.length > 1500 || links.length > 25000)
    return yield* fail("Limit the link map to 1,500 pages and 25,000 links. Choose a smaller directory with its own entry page.");
  return { pages,links,excluded: (data[2]!.results[0] as { n:number }).n - pages.length };
});

export const inventory = operation(function* (ctx: ToolCtx, site: string, start?: unknown): Steps<Inventory> {
  const entry = start === undefined ? site : address(start,site);
  if (!entry.endsWith("/")) return yield* fail("Use the homepage or a directory entry ending with /.");
  const { pages,links,excluded } = yield* load(ctx,site,entry);
  const lookup = new Map(pages.map((p,i) => [p.url,i]));
  const root = lookup.get(entry);
  if (root == null) return yield* fail("Add the entry page to Pages as a public indexable URL with a matching canonical first.");
  if (!pages[root]!.links_known) return yield* fail("Record the entry page’s internal links, including an empty list if none were found. An unchecked homepage cannot establish routes.");
  const ids = new Map(pages.map((p,i) => [p.id,i]));
  const edges = pages.map(() => [] as number[]);
  for (const link of links) edges[ids.get(link.src)!]!.push(ids.get(link.dst)!);
  for (const row of edges) row.sort((a,b) => a-b);
  const version = yield* sha256Hex(JSON.stringify([entry,pages.map(p => [p.url,p.revision]),edges]));
  return { site,entry,pages,edges,lookup,root,version,excluded };
});

export function indexOf(data: Inventory, value: unknown) {
  const found = data.lookup.get(address(value,data.site));
  if (found === undefined) throw new OpError("Choose a tracked, indexable public page in this directory with no conflicting canonical.");
  return found;
}
