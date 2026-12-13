import { describe, expect, it } from "vitest";
import { normalizePage } from "../src/pages/normalize";
import { bingCheck, googleCheck } from "../src/pages/inspection";
import { localIssues, pageIssues } from "../src/pages/issues";
import type { PageDetails, PageRecord } from "../src/pages/model";

const root = "https://example.org/";
const url = root + "pricing";
const row: PageRecord = {
  ...normalizePage({ url, intent: 5 }, root, 1), observed_at: 1, revision: 1,
  incoming: 0, outgoing: 0, broken: 0, duplicates: 0,
};
const data = { inspectionResult: { indexStatusResult: { verdict: "FAIL", indexingState: "BLOCKED_BY_META_TAG",
  googleCanonical: root, lastCrawlTime: "2026-10-01T08:00:00Z" } } };
const google = googleCheck(data, url, 100);
const page: PageDetails = { inventory: row, metrics: {}, checks: { gsc: google }, latest_change: null, url, issues: [], priority: 0 };
const issues = (p: PageDetails) => pageIssues(p, root, false).map(i => i.kind);

describe("page inventory", () => {
  it("supports same-site relative links, deduplicates anchors and rejects external links", () => {
    const item = normalizePage({ url, links: [root + "help#item", "/help", "/pricing", "/guide?plan=1"] }, root, 20);
    expect(item.links).toEqual([root + "guide?plan=1", root + "help"]);
    expect(item.links_known).toBe(1);
    expect(row.links_known).toBe(0);
    for (const link of ["//elsewhere.example.org/", "/\\elsewhere.example.org/path", "http://example.org/test", "javascript:bad()"])
      expect(() => normalizePage({ url, links: [link] }, root, 20)).toThrow();
  });
  it("treats missing inventory and deliberate exclusions separately", () => {
    expect(localIssues(row, root, false).map(i => i.kind)).toEqual(["firsthand"]);
    expect(localIssues(row, root, true).map(i => i.kind)).toContain("internal_links");
    expect(issues(page)).toEqual(["indexing", "canonical", "firsthand"]);
    expect(issues({ ...page, inventory: { ...row, expectation: "noindex" } })).toEqual([]);
    expect(issues({ ...page, inventory: null, metrics: { key_events: 4 } })).toEqual(["missing_record"]);
  });
  it("treats a crawl before a deployment as stale evidence", () => {
    const changed = { ...page, latest_change: google.last_crawl! + 100 };
    expect(issues(changed)).toContain("recrawl");
    expect(issues(changed)).not.toContain("indexing");
  });
  it("normalizes provider timestamps without inferring a Bing index verdict", () => {
    expect(google.last_crawl).toBe(Date.parse("2026-10-01T08:00:00Z") / 1000);
    const bing = bingCheck({ HttpStatus: 200, LastCrawledDate: "/Date(1316213995266-0700)/" }, url, 1);
    expect(bing.last_crawl).toBe(1316213995);
    expect(bing.verdict).toBe("HTTP 200");
    expect(bingCheck({ IsPage: false, LastCrawledDate: "/Date(-12000)/" }, url, 1).last_crawl).toBeNull();
    expect(() => googleCheck({}, url, 1)).toThrow();
    expect(() => bingCheck({}, url, 1)).toThrow();
  });
});
