import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { digest, proposal, providerInputs, target, targetHash } from "../src/actions/validate";
import type { Site } from "../src/sites/model";
import { restricted, storedPermission } from "../src/policy";

const site_url = "https://shop.example.org/";
const site = { site_url, revision: 3, properties: { gsc: "sc-domain:example.org", bing: site_url + "news", indexnow: site_url } } as Site;
const data = { site_url, operation: "indexnow_submit_urls", urls: [site_url + "b", site_url + "a"], reason: "Public release", external_id: "v1/indexnow" };

describe("submission validation", () => {
  it("normalizes order and deduplicates without changing the URLs", async () => {
    const p = proposal(site, data);
    const reordered = proposal(site, { ...data, urls: [data.urls[1], ...data.urls] });
    expect(providerInputs(p)).toEqual({ site_url, urls: [site_url + "a", site_url + "b"] });
    expect(await Effect.runPromise(targetHash(p))).toEqual(await Effect.runPromise(targetHash(reordered)));
    const first = await Effect.runPromise(digest(p, "agent", "version"));
    expect(await Effect.runPromise(digest(reordered, "agent", "version"))).toBe(first);
    for (const patch of [{ change_id: "c" }, { site_revision: 4 }, { urls: [site_url] }, { reason: "different" }, { property: "other" }])
      expect(await Effect.runPromise(digest({ ...p, ...patch }, "agent", "version"))).not.toBe(first);
    expect(await Effect.runPromise(digest(p, "other", "version"))).not.toBe(first);
    expect(await Effect.runPromise(digest(p, "agent", "rotated"))).not.toBe(first);
  });
  it("builds only allowed provider fields and enforces path and host boundaries", () => {
    const input = { ...data, operation: "bing_submit_urls", urls: [site_url + "news/update?lang=fr"] };
    expect(providerInputs(target(site, input))).toEqual({ site_url: site_url + "news", urls: input.urls });
    for (const url of [site_url + "newsletter", site_url + "news/../private", "https://other.example.org/news",
      "https://shop.example.org.evil.example.org/news", site_url + "news#top", site_url + "news/my post", "http://shop.example.org/news"])
      expect(() => target(site, { ...input, urls: [url] })).toThrow();
    const sitemap_url = site_url + "sitemap.xml";
    const sitemap = { ...data, operation: "gsc_submit_sitemap", urls: [sitemap_url] };
    expect(providerInputs(target(site, sitemap))).toEqual({ site_url: "sc-domain:example.org", sitemap_url });
    expect(() => target(site, { ...sitemap, urls: data.urls })).toThrow();
    expect(() => proposal(site, { ...data, site: "domain" })).toThrow();
    expect(() => proposal(site, { ...data, operation: "bing_remove_site" })).toThrow();
  });
});

describe("restricted access fallback", () => {
  it("presents an empty read grant to older deployments", () => {
    const permission = { scope: "write" as const, mode: "site" as const, grants: { sites: [site_url], gsc: ["sc-domain:example.org"] } };
    const stored = storedPermission(permission);
    expect(stored).toEqual({ scope: "read", grants: {}, policy: permission });
    expect(restricted(stored.policy)).toEqual(permission);
    for (const grants of [null, {}, { sites: [] }, { sites: [site_url], gsc: [] }, { sites: [site_url, "https://example.org/"] }])
      expect(restricted({ ...permission, grants })).toBeNull();
    expect(restricted({ ...permission, mode: "direct" })).toBeNull();
  });
});
