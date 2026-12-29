import { describe, expect, it } from "vitest";
import { branches, fanout, outcomes } from "../src/coverage/answers";
import { normalized, pageIndex, suggestions, type Matches } from "../src/coverage/matches";
import { eligibleUrl, targetState } from "../src/coverage/targets";
import type { Page, Question, Target, Trace } from "../src/coverage/model";

const root = "https://shop.example.com/";
const page: Page = { url: root + "pricing", title: "Calendar plans", topic: "Studio plans",
  revision: 4, expectation: "index", canonical: "", proof_count: 1 };
const q: Question = { id: "q", question: "Best calendar plans for studios", active: 1, intent: 4, market: "US", language: "en", topic: "" };
const row: Trace = { id: "a", prompt_id: "q", current: 1, choices: ["Harbor"], observed_at: 200000,
  engine: "Atlas", model: "A", channel: "api", citations: [page.url], searches: ["Studio fees", "studio   fees"], followups: ["Studio fees"] };
const target: Target = { prompt_id: "q", url: page.url, page_revision: page.revision, proof_index: 0, updated_at: 3000, note: "Example shown", revision: 1 };
const reports: Matches = { pairs: new Map(), queries: new Map(), traffic: new Map() };

describe("buyer answer map", () => {
  it("keeps search and follow-up counts distinct and examples unique within each answer", () => {
    const { list, recurring } = fanout([row,{ ...row,id: "b",engine: "Pilot",observed_at: 60000 }]);
    expect(recurring).toBe(1);
    expect(branches(list,reports)).toEqual([{
      term: "Studio fees", days: 2, engines: 2, answers: 2, searches: 2, followups: 2, examples: ["a","b"],
      url_count: 0,urls: [], bing: null,
    }]);
    expect(fanout([row,{ ...row,id:"c" }]).recurring).toBe(0);
    expect(normalized("  Ｓtudio  FEES ")).toBe("studio fees");
    expect(normalized("What’s included?")).not.toBe(normalized("Whats included"));
  });

  it("bounds distinct terms even for very repetitive large studies", () => {
    const many = Array.from({ length: 200 },(_,i) =>
      ({ ...row,id: String(i),searches: Array.from({ length: 30 },(_,j) => String(30*i+j)) }));
    const result = fanout(many);
    expect(result.limited).toBe(true);
    expect(result.list.size).toBe(5000);
    expect(result.list.get("studio fees")?.answers).toBe(200);
  });

  it("requires fresh reviews to infer that a competitor was chosen", () => {
    const result = outcomes([row,{ ...row,id: "b",choices: [] },{ ...row,id: "c",current: 0 },
      { ...row,id: "d",choices: null },{ ...row,id: "e",choices: ["Harbor","Mine"] }],root,"Mine");
    expect(result.stats).toMatchObject({ answers: 5, citations: 5, reviewed: 3, recommended: 1, first: 0,
      cited_but_lost: 1, competitor_only: 1, competitor: "Harbor", rival_example: "a", reclassify: 1, next_review: "c" });
  });

  it("excludes alternate hosts, contact and query URLs from public page candidates", () => {
    for (const other of ["http://shop.example.com/","https://www.shop.example.com/","https://shop.example.com.evil.org/",
      page.url + "?code=foo",page.url + "#private",page.url + "%40",page.url + "/../private"])
      expect(eligibleUrl(other,root)).toBe(false);
  });

  it("requires meaningful text overlap and ranks observed links ahead of wording", () => {
    const alt = root + "offer";
    const index = pageIndex(root,[page,{ ...page,title: "Calendar",topic:"",url:root+"news" },
      { ...page,canonical:page.url,url:root+"duplicate" }]);
    const items = suggestions(q,index,reports,[],new Map([[alt,2],[root+"duplicate",4]])).pages;
    expect(items.map(p => p.url)).toEqual([alt,page.url]);
    expect(items[0]?.revision).toBeNull();
    expect(items[1]?.overlap).toEqual(["calendar","plans"]);
  });

  it("deduplicates a term that appears in both the question and observed searches", () => {
    const key = normalized(q.question);
    const pairs: Matches["pairs"] = new Map();
    pairs.set(key,[
      { url:page.url,row:{ clicks:3,impressions:100 },from:"google" },
      { url:page.url,row:{ citations:9 },from:"bing" },
    ]);
    const result = suggestions(q,pageIndex(root,[page]),{ ...reports,pairs },[key,key],new Map());
    expect(result.count).toBe(1);
    expect(result.pages[0]).toMatchObject({ queries:1,google:{ clicks:3,impressions:100 },bing:9,traffic:null });
  });

  it("requires a current page and separate proof selection, with rechecks after 90 days", () => {
    const end = target.updated_at + 90*86400;
    expect(targetState(end-1,target,page)).toBe("supported");
    expect(targetState(end,target,page)).toBe("recheck");
    expect(targetState(end-1,target,{ ...page, revision:5 })).toBe("recheck");
    expect(targetState(end-1,target,{ ...page, expectation:"redirect" })).toBe("recheck");
    expect(targetState(end-1,{ ...target, proof_index:null },page)).toBe("needs_proof");
    expect(targetState(end-1,undefined,undefined,3)).toBe("candidate");
    expect(targetState(end-1)).toBe("unmapped");
  });
});
