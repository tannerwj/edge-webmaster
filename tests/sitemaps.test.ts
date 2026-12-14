import { expect, it } from "vitest";
import { draftEntries } from "../src/sitemaps/draft";
import { reconcile,visible } from "../src/sitemaps/reconcile";
import { dateValue,directoryFor,fileFor,publicUrl } from "../src/sitemaps/validate";
import { asXml, parseFile } from "../web/src/sitemaps/format";

const site = "https://tools.example.com/";
const sitemap_url = site+"sitemap.xml";
const page = (slug:string, expectation="index")=>({url:site+slug,canonical:"",expectation,revision:1,modified_at:null});
const now = Date.parse("2026-01-01T01:20:00Z")/1000;

it("limits sitemap checks to normalized public URLs within the selected host and directory",()=>{
  for (const raw of ["//host","http://tools.example.com/","https://x.example.com/",site+"/x",site+"x?tracking",site+"a#b",site+"z%40b",site+"parent/../item",site+"a b"])
    expect(()=>publicUrl(raw,site)).toThrow();
  expect(directoryFor("/plans/",site)).toBe(site+"plans/");
  expect(()=>fileFor(site,{sitemap_url,directory:"/plans/",entries:[site+"plans-a/"]})).toThrow(/outside/);
  expect(()=>fileFor(site,{sitemap_url,kind:"index",complete:true,entries:[site]})).toThrow();
  expect(()=>fileFor(site,{sitemap_url,entries:Array(1001).fill(site)})).toThrow();
  expect(()=>fileFor(site,{sitemap_url,entries:[{ url:site,lastmod:"private notes" }]})).toThrow();
});

it("validates leap days, explicit offsets, time precision and lastmod drift",()=>{
  expect(dateValue("2024-02-29")).toBe(Date.parse("2024-02-29")/1000);
  for (const raw of ["2025-02-29","2025-04-31","2025-00-01","2025-02-01T10:00","2025-01-01T24:00:00Z"])
    expect(dateValue(raw)).toBeNull();
  expect(dateValue("2026-01-01T02:20:00.425+01:00")).toBe(now);
  const dates=["2026-01-01","2026-01-01T01:18:00Z","2026-02-30","2026-05-30"];
  const entries=dates.map((lastmod,i)=>({url:site+i,lastmod}));
  const pages=entries.map((_,i)=>({...page(""+i),modified_at:now}));
  const {rows,summary}=reconcile(fileFor(site,{sitemap_url,entries}),pages,undefined,now);
  expect(summary.date_issues).toBe(3);
  expect(rows.sort((a,b)=>a.url.localeCompare(b.url)).map(r=>r.flags)).toEqual([[],["older"],["invalid_date"],["future"]]);
});

it("distinguishes a removal from an omission and compares duplicate dates in any order",()=>{
  const entries=[{url:site,lastmod:"2026-01-01"},{url:site}];
  const prior=[...entries].reverse().concat({url:site+"b"},{url:site+"gone"});
  const pages=[page(""),page("b"),page("gone","gone")];
  const file=fileFor(site,{sitemap_url,entries});
  const partial=reconcile(file,pages,prior,now);
  expect(partial.summary).toMatchObject({duplicates:1,issues:1,removed:2,missing:null,changed:0});
  expect(partial.rows.filter(r=>visible(r,"missing"))).toHaveLength(0);
  const all=reconcile({...file,complete:true},pages,prior,now);
  expect(all.summary).toMatchObject({missing:1,removed:2});
  expect(all.rows.find(r=>visible(r,"missing"))).toMatchObject({change:"removed",url:site+"b"});
  expect(all.rows.find(r=>visible(r,"listed"))?.flags).toContain("different_dates");
});

it("compares child files without treating them as pages",()=>{
  const entries=[sitemap_url,site+"urls",site+"unknown",site+"index"];
  const file=fileFor(site,{sitemap_url,entries,kind:"index"});
  const {summary,rows}=reconcile(file,[page("index"),page("urls","urlset")],undefined,now);
  expect(summary).toMatchObject({conflicts:1,child_issues:2,issues:3,missing:null,untracked:0});
  expect(rows.flatMap(r=>r.flags).sort()).toEqual(["missing_child","nested_index","self"]);
});

it("escapes XML and drafts only eligible URLs with known past edit dates",()=>{
  const pages=[page(""),page("old","redirect"),{...page("copy"),canonical:site},page("x?session=abc"),
    {...page("a&b"),modified_at:now},{...page("future"),modified_at:now+1}];
  const draft=draftEntries(pages,site,now);
  expect(draft.excluded).toEqual({expectation:1,canonical:1,private_or_unsupported:1});
  expect(draft.entries).toHaveLength(3);
  const xml=asXml(draft.entries);
  expect(xml).toContain("a&amp;b</loc><lastmod>2026-01-01</lastmod>");
  expect(xml.match(/<lastmod>/g)).toHaveLength(1);
  expect(parseFile(site+"\r\n\n"+site+"B\n").entries).toEqual([{url:site},{url:site+"B"}]);
});
