import * as Effect from "effect/Effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findOpportunities, searchRows, type SearchRow } from "../src/signals/search";
import { googleReports, searchScope } from "../src/signals/google";
import { aiSource } from "../src/signals/acquisition";
import { dates } from "../src/signals/period";
import type { ToolCtx } from "../src/registry";

const page = "https://example.org/page";
const row = (override: Partial<SearchRow> = {}): SearchRow => ({
  query: "a query", page, clicks: 5, impressions: 100, ctr: 0.05, position: 8, ...override,
});

afterEach(() => vi.useRealTimers());
describe("opportunity evidence", () => {
  it("discovers rows outside the top ten and retains zero-click candidates", () => {
    const rows = Array.from({ length: 10 }, (_, i) => row({ query: String(i), position: 2 }));
    rows.push(row({ impressions: 500, clicks: 0, ctr: 0 }));
    const { findings } = findOpportunities(rows, [], [], 25, 5);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.kind).toBe("near_page_one");
    expect(findings[0]?.query).toBe("a query");
  });
  it("requires comparable peers for a CTR gap", () => {
    const peers = [1, 2, 3].map(n => row({ query: String(n), position: 2 }));
    const weak = row({ position: 2, ctr: 0, clicks: 0 });
    expect(findOpportunities([...peers, weak], [], [], 20, 5).counts).toEqual({ ctr_gap: 1 });
    expect(findOpportunities([peers[0]!, weak], [], [], 20, 5).counts).toEqual({});
  });
  it("insists on both periods for decline and different pages for overlap", () => {
    const q = [row(), row({ page: page + "/alt" })];
    const previous = [row({ clicks: 35 }), row({ page: page + "/gone", clicks: 40 })];
    const report = findOpportunities(q, [row()], previous, 25, 10);
    expect(report.counts).toEqual({ near_page_one: 2, decay: 1, overlap: 1 });
    expect(report.findings.every(i => i.priority <= 100 && i.priority > 0)).toBe(true);
    expect(findOpportunities([row(), row()], [], [], 25, 1).counts.overlap).toBeUndefined();
  });
  it("drops incomplete rows and leaves absent position unknown", () => {
    expect(searchRows([{}, { keys: [page], clicks: 0, impressions: 75 }], "page")).toEqual([
      { page, query: "", clicks: 0, impressions: 75, ctr: 0, position: null },
    ]);
  });
  it("uses comparable inclusive windows across leap days, time zones and DST", () => {
    vi.useFakeTimers().setSystemTime(new Date("2024-03-12T00:11:00Z"));
    expect(dates(7).current.end_date).toBe("2024-03-08");
    expect(dates(7, "2024-03-02")).toMatchObject({
      current: { start_date: "2024-02-25", end_date: "2024-03-02" },
      previous: { start_date: "2024-02-18", end_date: "2024-02-24" },
    });
    expect(() => dates(7, "2023-02-29")).toThrow();
  });
});

describe("GA4 referral attribution", () => {
  it("recognizes exact and subdomain AI hosts without matching lookalike or missing sources", () => {
    expect(["chatgpt.com", "www.perplexity.ai", "Claude.ai", "gemini.google.com"].every(aiSource)).toBe(true);
    expect(["", "(direct)", "chatgpt.com.example.org", "unrelatedchatgpt.com", "google.com"].some(aiSource)).toBe(false);
  });
});

describe("Google generative AI search scope", () => {
  it("rejects unsupported query dimensions, filters and search types", () => {
    for (const extra of [{ dimensions: ["query"] }, { filters: [{ dimension: "query" }] }, { search_type: "news" }])
      expect(() => searchScope({ scope: "generativeAi", ...extra })).toThrow();
    expect(searchScope({ scope: "generativeAi", search_type: "webMultimodal" })).toBe("generativeAi");
    expect(searchScope({})).toBeUndefined();
  });
  it("reads both windows and enforces the escaped page prefix", async () => {
    const calls: Record<string, unknown>[] = [];
    const tool = googleReports((_, args) => Effect.sync(() => {
      calls.push(args);
      return { rows: (args.dimensions as string[])[0] === "page"
        ? [{ keys: ["https://sibling.example.org/a+b/page"], clicks: 3, impressions: 100 }] : [] };
    })).find(t => t.name === "gsc_get_ai_performance")!;
    const response = await Effect.runPromise(tool.handler({} as ToolCtx, { site_url: "sc-domain:example.org", page_prefix: "https://example.org/a+b/" }));
    expect(calls).toHaveLength(4);
    expect(calls.every(c => c.scope === "generativeAi")).toBe(true);
    expect(calls[0]?.filters).toEqual([{ dimension: "page", operator: "includingRegex", expression: "^https://example\\.org/a\\+b/" }]);
    expect(response).toMatchObject({ current: null, previous: null, pages: [], trend: [] });
  });
});
