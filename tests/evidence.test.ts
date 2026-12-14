import { describe, expect, it } from "vitest";
import { sourceCheck } from "../src/evidence/checks";
import { gaps } from "../src/evidence/report";
import type { Claim } from "../src/evidence/model";
import { profileFor } from "../src/sites/validate";

const fact = "Appointments sync automatically.";
const site = { name: "Alpine", site_url: "https://example.com/", properties: {}, revision: 1,
  created_at: 0, updated_at: 0, profile: profileFor({ facts: [fact] }) };
const base = { fact, finding: "supports", excerpt: "Automatic sync is included.", url: "https://docs.example.com/plans" };
const row: Claim = { fact, checked_urls: 0, latest: null, stale: 0, owned_support: 0, conflicts: 0, independent_publishers: 0,
  distinct_excerpts: 0, flagged_answers: 0, example_id: null };

describe("source evidence", () => {
  it("requires a saved fact and excerpt, and separates independent publishers", () => {
    expect(sourceCheck(site, base).relation).toBe("owned");
    expect(() => sourceCheck(site, { ...base, relation: "independent", publisher: "Somebody" })).toThrow();
    expect(() => sourceCheck(site, { ...base, fact: "Other" })).toThrow();
    expect(() => sourceCheck(site, { ...base, excerpt: undefined })).toThrow();
    const other = { ...base, url: "https://other.example.org/docs?utm_source=campaign#features" };
    expect(sourceCheck(site, other)).toMatchObject({ relation: "unknown", url: "https://other.example.org/docs" });
    expect(() => sourceCheck(site, { ...other, relation: "independent" })).toThrow();
    expect(sourceCheck(site, { ...base, finding: "unavailable", excerpt: "" }).excerpt).toBe("");
  });
  it("gives contradictions precedence over freshness and missing evidence", () => {
    expect(gaps({ ...row, conflicts: 1, stale: 1 })[0]?.kind).toBe("contradiction");
    expect(gaps({ ...row, stale: 1 })[0]?.kind).toBe("expired");
    expect(gaps({ ...row, flagged_answers: 1 })[0]?.priority).toBeGreaterThan(gaps(row)[0]!.priority);
    expect(gaps({ ...row, owned_support: 1 })).toEqual([]);
  });
});
