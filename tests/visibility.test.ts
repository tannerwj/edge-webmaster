import { describe, expect, it } from "vitest";
import { additionalNames, canonicalSource, extractCitations, hasPhrase, isOwned, mentions, reviewFor } from "../src/visibility/extract";
import type { Site } from "../src/sites/model";
import { profileFor } from "../src/sites/validate";
import { analyze, matchedCohorts, stats } from "../src/visibility/metrics";
import { parseResponse } from "../src/visibility/engines";
import { positioning } from "../src/visibility/positioning";
import { focusGraph } from "../src/visibility/graph";
import type { Observation } from "../src/visibility/model";
import { visibilityFindings } from "../src/visibility/reports";

const site: Site = { site_url: "https://harbor.example/", name: "Harbor", profile: profileFor({
  competitors: ["Peak", "C++"], aliases: ["Harbour"], facts: ["Calendar sync is included."],
}), revision: 1, properties: {}, created_at: 1, updated_at: 1 };
const url = "https://news.example/tools";
const row = (partial: Partial<Observation> = {}): Observation => ({
  id: "answer", prompt_id: "question-1", question: "Best calendar?", topic: "Scheduling",
  market: "", language: "", intent: 5, engine: "Model", model: "v1", channel: "import", observed_at: 1,
  mentions: ["Harbor", "Peak"], review: null, revision: 0, citations: [url], searches: [], followups: [], ...partial,
});
const endorse = (...recommendations: string[]) => ({ recommendations, note: "", associations: [], fact_issues: [] });

describe("answer extraction", () => {
  it("deduplicates tracking links while keeping semantic parameters", () => {
    const urls = extractCitations(`[title](${url}?utm_campaign=one#frag) and ${url}?q=blue. See https://wiki.example/Cost_(unit).`, [url]);
    expect(urls).toEqual([url, url + "?q=blue", "https://wiki.example/Cost_(unit)"]);
    expect(() => canonicalSource("javascript:alert(1)")).toThrow();
    expect(isOwned("https://guide.harbor.example/doc", site.site_url)).toBe(true);
    expect(isOwned("https://myharbor.example/", site.site_url)).toBe(false);
  });
  it("does not treat a link or a substring as a mention", () => {
    expect(mentions(site, "Peaking. https://harbor.example/peak")).toEqual([]);
    expect(mentions(site, "HARBOUR, Peak and C++ all work.")).toEqual(["Harbor", "Peak", "C++"]);
    expect(hasPhrase("élan", "lan")).toBe(false);
    expect(hasPhrase("Use (A+B)? today", "(a+b)?")).toBe(true);
  });
  it("accepts newly found competitors only from the actual prose", () => {
    const answer = "Visit Peak or Pine Desk. https://rose.example/";
    expect(additionalNames(site, answer, ["Pine Desk"])).toEqual(["Pine Desk"]);
    for (const values of [["Pine Desk", "pine desk"], ["rose"], ["Peak"], ["Harbour"], ["Other"]])
      expect(() => additionalNames(site, answer, values)).toThrow();
  });
  it("demands evidence present in the answer and an explicit recommendation list", () => {
    const answer = "Peak is affordable. Harbor costs extra.";
    const brands = mentions(site, answer);
    const assess = (data: unknown) => reviewFor(data, answer, brands, site.profile.facts);
    expect(assess({ recommendations: ["peak", "Peak"] }).recommendations).toEqual(["Peak"]);
    expect(() => assess({})).toThrow();
    expect(() => assess({ recommendations: ["C++"] })).toThrow();
    expect(() => assess({ recommendations: [], fact_issues: [{ fact: site.profile.facts[0], claim: "a different claim" }] })).toThrow();
    expect(assess({ recommendations: [], fact_issues: [{ fact: site.profile.facts[0], claim: "Harbor costs extra." }] }).fact_issues).toHaveLength(1);
  });
});

describe("recommendation measurement", () => {
  it("keeps unreviewed answers out of recommendation denominators", () => {
    expect(stats(site, [row()]).recommendation_rate).toBeNull();
    const values = stats(site, [row({ citations: [site.site_url, site.site_url + "products"] }),
      row({ review: endorse("Peak", "Harbor") }), row({ review: endorse() })]);
    expect(values).toMatchObject({ citations: 1, mentions: 3, recommendations: 1, first: 0, reviewed: 2, share: 0.5, recommendation_rate: 0.5 });
    expect(stats(site, []).citation_rate).toBeNull();
  });
  it("weights matched cohorts equally and excludes provider changes", () => {
    const a = row({ review: endorse("Harbor") });
    const b = row({ prompt_id: "2", review: endorse("Peak") });
    const extra = row({ model: "v2" });
    const result = matchedCohorts(site, [a, a, a, b, extra], [b, a]);
    expect(result).toMatchObject({ matched: 2, excluded: 1, current: { answers: 4, recommendation_rate: 0.5 }, previous: { recommendation_rate: 0.5 } });
    expect(matchedCohorts(site, [row()], [a]).previous.recommendation_rate).toBeNull();
  });
  it("ranks sources by reach, commercial intent and effort, and flags repeat competitor wins", () => {
    const rows = [row({ review: endorse("Peak") }), row({ review: endorse("Peak"), citations: [url, site.site_url] })];
    const report = analyze(site, rows, [{ url, effort: 2, cost: 10, note: "editorial review" }]);
    const source = report.urls.find(i => i.url === url)!;
    expect(source).toMatchObject({ citations: 2, reach: 1, frequency: 1, coverage: 1, score: 50, score_per_cost: 5 });
    expect(visibilityFindings(report).map(i => i.kind).sort()).toEqual(["publisher", "recommendation_gap"]);
  });
  it("distinguishes co-occurrence from explicitly attributed brand characteristics", () => {
    const a = row({ review: { ...endorse("Peak"), associations: [
      { brand: "Peak", sentiment: "positive", evidence: "affordable", attributes: ["affordable"] },
    ] } });
    expect(focusGraph([a], { type: "brand", name: "Harbor" }, 5).neighbors.map(n => n.name)).not.toContain("affordable");
    const graph = focusGraph([a], { type: "attribute", name: "affordable" }, 5);
    expect(graph.neighbors.filter(n => n.type === "brand").map(n => n.name)).toEqual(["Peak"]);
    expect(graph.neighbors.find(n => n.name === "Peak")?.examples).toEqual(["answer"]);
  });
});

describe("visibility engine responses", () => {
  const message = { type: "message", content: [{ type: "output_text", text: "Reviews [1, 3].", annotations: [
    { type: "url_citation", url: "https://shop.example.org/list" }, { type: "url_citation", url: "javascript:bad()" },
  ] }] };
  const search = { type: "search_results", results: [1, 2, 3].map(id => ({ id, url: "https://wiki.example.org/" + id })) };
  it("counts only referenced search results, annotations and valid sources", () => {
    expect(parseResponse({ output: [search, message] }, "Perplexity").citations).toEqual([
      "https://shop.example.org/list", "https://wiki.example.org/1", "https://wiki.example.org/3",
    ]);
    expect(parseResponse({ output: [search, message] }, "OpenAI").citations).toEqual(["https://shop.example.org/list"]);
  });
  it("rejects aborted, refused or incomplete answers", () => {
    expect(() => parseResponse({ output: [message], status: "incomplete" }, "OpenAI")).toThrow();
    expect(() => parseResponse({ output: [search] }, "Perplexity")).toThrow();
    expect(() => parseResponse({ error: { message: "no" }, output: [message] }, "OpenAI")).toThrow();
  });
});

describe("competitive positioning", () => {
  it("requires two questions on different dates for patterns and counts one tag per answer", () => {
    const review = { ...endorse("Pine", "Peak"), additional_brands: ["Pine"], associations: [{
      brand: "Peak", attributes: ["Friendly", "friendly"], evidence: "Great", sentiment: "positive" as const,
    }] };
    const first = row({ review, mentions: ["Peak", "Pine"] });
    const duplicate = row({ ...first, id: "b" });
    const report = positioning(site, [first, duplicate]);
    expect(report.attributes[0]).toMatchObject({ pattern: false, answers: 2, commercial: 2, missed: 2 });
    expect(report.emerging[0]).toMatchObject({ brand: "Pine", first: 2, questions: 1 });
    const next = row({ ...first, id: "c", prompt_id: "c", observed_at: 86401 });
    expect(positioning(site, [first, next]).attributes[0]).toMatchObject({ pattern: true, days: 2, questions: 2 });
  });
});
