import { describe, expect, it } from "vitest";
import { matchSites, type Listing } from "../src/sites/matching";

const root = "https://example.com/";
const sub = "https://www.example.com/";
const main: Listing = { provider: "gsc", property: "sc-domain:example.com", evidence: "siteOwner" };
const stream: Listing = { provider: "ga4", property: "10", stream: sub, evidence: "Default URL" };

describe("site matching", () => {
  it("separates www and apex properties and keeps parent scopes explicit", () => {
    const results = matchSites([main, stream, { provider: "cloudflare", property: root, evidence: "Active" },
      { ...main, property: root }, { ...main, property: root + "folder/" }]);
    expect(results.size).toBe(2);
    expect(results.get(root)?.filter(m => m.suggested).map(m => m.provider).sort()).toEqual(["cloudflare", "gsc"]);
    expect(results.get(root)?.find(m => m.basis === "prefix")?.suggested).toBe(false);
    expect(results.get(root)?.find(m => m.basis === "domain")?.suggested).toBe(false);
    expect(results.get(sub)?.filter(m => m.suggested).map(m => m.provider)).toEqual(["ga4"]);
    expect(results.get(sub)?.filter(m => m.basis === "parent")).toHaveLength(2);
  });
  it("never selects an ambiguous GA4 ID and deduplicates streams", () => {
    const results = matchSites([stream, stream, { ...stream, property: "20" }]);
    expect(results.get(sub)).toHaveLength(2);
    expect(results.get(sub)?.some(m => m.suggested)).toBe(false);
  });
  it("respects authorized sites, including label boundaries", () => {
    const other = "https://notexample.com/";
    const results = matchSites([main, stream], [other, sub]);
    expect(results.has(root)).toBe(false);
    expect(results.get(other)).toHaveLength(0);
    expect(results.get(sub)?.some(m => m.basis === "parent")).toBe(true);
  });
  it("rejects invalid, insecure, and private credential URLs and avoids auto-selecting uncertain links", () => {
    const results = matchSites([{ ...main, uncertain: true }, { ...main, property: "http://other.example.com/" },
      { ...main, property: "https://user:password@hidden.example.com/" }, { ...stream, property: "" },
      { ...stream, stream: "https://127.0.0.1/" }, { ...stream, property: "bogus" }]);
    expect([...results.keys()]).toEqual([root]);
    expect(results.get(root)?.[0]?.suggested).toBe(false);
  });
});
