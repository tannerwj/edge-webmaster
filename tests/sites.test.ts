import { describe, expect, it } from "vitest";
import { validGrants } from "../src/grants";
import { listField, profileFor, propertiesFor, sitePage, siteRoot } from "../src/sites/validate";

describe("Site records", () => {
  const site = "https://www.example.com/";
  it("normalizes just the site root, preserving provider identifiers", () => {
    expect(siteRoot("  WWW.Example.COM ")).toBe(site);
    const properties = { gsc: "sc-domain:example.com", bing: site + "de/", cloudflare: "https://example.com/", ga4: "properties/42", indexnow: site };
    expect(propertiesFor(properties, site)).toEqual({ ...properties, ga4: "42" });
    expect(sitePage(site + "news?p=2", site)).toBe(site + "news?p=2");
  });

  it.each(["http://example.com", "ftp://a.example.com/", "localhost", "127.0.0.1", "https://x:pw@example.org/", "example.com/page", "example.com?foo", "a.example.com:8080"])("rejects invalid root %s", input => {
    expect(() => siteRoot(input)).toThrow();
  });

  it("rejects unrelated properties and misleading origins", () => {
    for (const invalid of [{ gsc: "sc-domain:ample.com" }, { bing: "https://example.com/" }, { cloudflare: site + "foo" },
      { ga4: "bogus" }, { key: "something" }, { indexnow: "https://example.com/" }])
      expect(() => propertiesFor(invalid, site)).toThrow();
    expect(() => sitePage("https://www.example.com.attacker.org/", site)).toThrow();
  });

  it("limits and deduplicates inputs", () => {
    expect(profileFor({ topics: ["one", " one "] }).topics).toEqual(["one"]);
    expect(() => listField(["one", "two"], "topics", 1)).toThrow();
    expect(() => profileFor({ competitors: [false] })).toThrow();
  });

  it("requires exact site grants", () => {
    expect(validGrants({ sites: [site] })).toBe(true);
    expect(validGrants({ sites: [] })).toBe(true);
    expect(validGrants({ sites: ["https://www.example.com"] })).toBe(false);
    expect(validGrants({ sites: ["sc-domain:example.com"] })).toBe(false);
  });
});
