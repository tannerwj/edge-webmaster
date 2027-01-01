import { describe, expect, it } from "vitest";
import { restricted, storedPermission } from "../src/policy";
import { guidance } from "../src/provisioning/guidance";
import { onboardingTools } from "../src/provisioning/tools";
import type { ToolCtx } from "../src/registry";
import type { Integration } from "../src/sites/discovery-model";
import { profileFor } from "../src/sites/validate";
import { suggestions } from "../src/visibility/prompts";

const root = "https://catalog.example.org/";
const grants = { sites: [root], pagespeed: [] };
const onboarding = { gsc: "domain", ga4: "123", bing: true, indexnow: true } as const;
const grant = { mode: "site", scope: "write", grants, onboarding } as const;

describe("property setup permissions", () => {
  it("persists an explicit choice without giving older servers raw write access", () => {
    const stored = storedPermission(grant);
    expect(stored).toMatchObject({ scope: "read", grants: {} });
    expect(restricted(stored.policy)).toEqual(grant);
    expect(restricted({ ...grant, onboarding: undefined })).not.toHaveProperty("onboarding");
  });

  it("rejects invalid persisted permissions before enabling setup", () => {
    for (const override of [
      { grants: null }, { grants: { sites: [] } }, { grants: { sites: [root, "https://example.org/"] } },
      { scope: "read" }, { mode: "review" }, { mode: "direct" }, { grants: { ...grants, ga4: ["123"] } },
      { onboarding: {} }, { onboarding: { bing: false } }, { onboarding: { gsc: "any" } },
      { onboarding: { ga4: "0" } }, { onboarding: { ga4: "accounts/123" } }, { onboarding: { cloudflare: true } },
    ]) expect(restricted({ ...grant, ...override })).toBeNull();
  });

  it("exposes just the selected, non-destructive setup methods", () => {
    const tools = onboardingTools(onboarding);
    expect(tools.map(t => t.name).sort()).toEqual([
      "bing_add_site", "bing_verify_site", "ga4_create_property", "ga4_create_web_stream",
      "gsc_add_site", "gsc_get_verification_proof", "gsc_verify_site", "indexnow_prepare_site", "indexnow_verify_site",
    ]);
    expect(tools.every(t => t.write && !t.destructive && t.inputSchema.properties)).toBe(true);
    expect(onboardingTools({ gsc: "domain_cloudflare" }).map(t => t.name)).toContain("gsc_publish_verification_txt");
    expect(onboardingTools({ gsc: "prefix" }).map(t => t.name)).not.toContain("gsc_publish_verification_txt");
  });

  it("gives connection owners actionable instructions without disclosing credentials", () => {
    const ctx = { mode: "review", scope: "write" } as ToolCtx;
    for (const [provider, connection, hint] of [
      ["cloudflare", "cloudflare-ai-crawl", "Zone Read"], ["clarity","microsoft-clarity","Data Export"],
      ["gsc","google-search-console","siteverification.verify_only"], ["ga4","google-analytics","analytics.edit"],
      ["bing","bing-webmaster","API key"],
    ]) {
      const step = guidance(ctx, root, { provider, connection, state: "connect" } as Integration, []);
      expect(step).toMatchObject({ owner_action_required: true, path: "/connections/" + connection });
      expect(JSON.stringify(step)).toContain(hint);
    }
  });
});

describe("audience questions", () => {
  const profile = profileFor({ topics: ["novel adaptations"], competitors: ["Another site"] });
  it("keeps commerce questions by default and the media override local to one call", () => {
    const draft = suggestions(profile, "Library", { question_style: "media", titles: ["Great Expectations"], year: 2029 });
    expect(draft.map(p => p.question)).toEqual(expect.arrayContaining([
      "What is Great Expectations based on?", "When does Great Expectations release?",
      "Where can I watch Great Expectations?", "What novel adaptations are coming out in 2029?",
    ]));
    expect(JSON.stringify(draft)).not.toMatch(/actually cost|alternatives to/);
    expect(suggestions(profile, "Library", {}).some(p => p.question.includes("actually cost"))).toBe(true);
  });
  it("uses profile topics for titles, lookups and explainers", () => {
    const prompts = (question_style: string) => suggestions(profileFor({ question_style, topics: ["Great Expectations"] }), "Library", {year: 2030});
    expect(prompts("media")[0]?.question).toBe("What is Great Expectations based on?");
    expect(prompts("catalog").map(x => x.question)).toContain("Where can I find Great Expectations?");
    expect(prompts("informational").map(x => x.question)).toContain("What should a beginner know about Great Expectations?");
    expect(() => suggestions(profile, "Library", { question_style: "unknown" })).toThrow();
    expect(() => suggestions(profile, "Library", { year: 2.5 })).toThrow();
  });
});
