import { describe, expect, it } from "vitest";
import { normalizeManifest } from "../src/releases/input";
import { inspectRelease } from "../src/releases/inspect";
import type { Checked, Expected } from "../src/releases/model";
import { summarize } from "../src/releases/summary";

const root = "https://shop.example.com/";
const url = root + "plans";
const expected: Expected = { url, expectation: "index", canonical: "", revision: 1, intent: 4 };
const ok = { url, status: 200, robots_allowed: true, noindex: false };
function audit(pages: unknown[], inventory = [expected], previous: Checked[] = [], complete = false) {
  return inspectRelease(root, normalizeManifest(root, { pages, complete }), inventory, previous);
}

describe("release evidence", () => {
  it("does not infer deletions from partial samples or siblings", () => {
    const more = [{ ...expected, url: root + "cart" }, { ...expected, url: root + "old", expectation: "gone" as const }];
    expect(audit([ok], more)).toHaveLength(1);
    const all = audit([ok], more, [], true);
    expect(all).toHaveLength(2);
    expect(all[1]?.issues).toEqual(["missing"]);
    expect(all[0]?.issues).toEqual(["untracked"]);
    const sub = normalizeManifest(root, { pages: [{ url: "/cat/a" }], prefix: "/cat/", complete: true });
    expect(inspectRelease(root, sub, [{ ...expected, url: root + "catalog" }], [])).toHaveLength(1);
  });

  it("validates scope, response types and private fields before saving observations", () => {
    for (const entry of [{ status: "404" }, { url: "https://bad.example.com/" }, { url: "//bad.example.com/" },
      { url: "/secret?token=abc" }, { redirect: "/login" }, { robots_allowed: "yes" }, { unknown: "private" },
      { canonical: "https://acct:pw@mail.example.com/" }, { noindex: 1 }, { url: "/page#" }])
      expect(() => audit([{ ...ok, ...entry }])).toThrow();
    expect(() => audit([ok, { ...ok, url: "/plans" }])).toThrow(/distinct/);
    expect(() => normalizeManifest(root, { pages: [ok], complete: "true" })).toThrow(/complete/);
    expect(() => normalizeManifest(root, { pages: [ok], prefix: "/foo/" })).toThrow(/prefix/);
  });

  it("distinguishes missing observations from an explicit exclusion and empty content", () => {
    expect(audit([{ url, status: 200 }])[0]?.outcome).toBe("incomplete");
    expect(audit([ok])[0]?.outcome).toBe("clear");
    for (const status of [204,205,301,404,500]) expect(audit([{ url, status }])[0]?.issues).toContain("lost");
    const broken = audit([{ ...ok, noindex: true, robots_allowed: false, has_title: false, schema_errors: 2, in_sitemap: true }]);
    expect(broken[0]?.issues).toEqual(["hidden","disallowed","title","schema","sitemap"]);
    const privatePage = [{ ...expected, expectation: "noindex" as const }];
    expect(audit([ok], privatePage)[0]?.issues).toContain("exposed");
    expect(audit([{ ...ok, noindex: true }], privatePage)[0]?.outcome).toBe("clear");
    expect(audit([{ ...ok, noindex: true, robots_allowed: false }], privatePage)[0]?.issues).toContain("inaccessible");
    expect(audit([{ url, status: 410 }], [{ ...expected, expectation: "gone" }])[0]?.outcome).toBe("clear");
  });

  it("detects cycles, chains, external moves and failed redirect targets", () => {
    const inventory = [{ ...expected, expectation: "redirect" as const }];
    const moved = { url, status: 301, redirect: "/target" };
    const target = (status: number) => ({ url: "/target", status });
    expect(audit([moved, target(200)], inventory)[0]?.outcome).toBe("clear");
    expect(audit([moved], inventory)[0]?.outcome).toBe("incomplete");
    expect(audit([moved, target(404)], inventory)[0]?.issues).toContain("failed_target");
    expect(audit([{ ...moved, redirect: "" }], inventory)[0]?.issues).toContain("empty_redirect");
    expect(audit([{ ...moved, redirect: "https://other.example.com/" }], inventory)[0]?.issues).toContain("outside");
    expect(audit([moved, { ...target(308), redirect: url }], inventory)[0]?.issues).toEqual(["loop", "chain"]);
  });

  it("treats a different canonical as a review signal and checks local targets", () => {
    const a = { ...ok, canonical: "/target", in_sitemap: true };
    const b = { ...ok, url: "/target", canonical: url, noindex: true };
    expect(audit([a,b])[0]?.issues).toEqual(["mismatch","canonical_target","canonical_loop","sitemap"]);
    expect(audit([ok], [{ ...expected, canonical: root + "preferred" }])[0]?.issues).toEqual(["unknown"]);
  });

  it("carries unverified checks forward until an explicit retest", () => {
    const prior = audit([{ ...ok, has_title: false }]);
    const first = audit([ok], [expected], prior);
    const second = audit([ok], [expected], first);
    expect(summarize(second, 1).outcome).toBe("incomplete");
    expect(second[0]?.unverified).toEqual(["title"]);
    const finished = audit([{ ...ok, has_title: true }], [expected], second);
    expect(summarize(finished, 1)).toMatchObject({ outcome: "clear", resolved: 1, unverified: 0 });
  });

  it("counts resolved findings only with corroborating observations on paired pages", () => {
    const prior = audit([{ ...ok, noindex: true, has_title: false, schema_errors: 3 }, { url: "/" }]);
    const rows = audit([{ ...ok, robots_allowed: false, has_title: true }], [expected], prior);
    expect(rows[0]?.resolved).toEqual(["hidden","title"]);
    expect(rows[0]?.unverified).toEqual(["schema"]);
    expect(rows[0]?.added).toEqual(["disallowed"]);
    expect(summarize(rows, prior.length)).toMatchObject({ outcome: "hold", compared: 1, not_retested: 1, resolved: 2, added: 1, unverified: 1 });
    expect(audit([{ url, status: 503 }], [expected], prior)[0]?.resolved).toEqual([]);
  });
});
