import { expect, it } from "vitest";
import { frictionReport } from "../src/clarity/normalize";

const site = "https://hello.example.com/";
const sensitive = [site + "?email=x", site + "x@y", site + "x%40y", site + "#private", site + "a".repeat(800), "https://hello.example.com.evil.org/"];
const metric = (name: string, urls = [site], count = "100", rate: unknown = "6") => ({
  metricName: name, information: urls.map(Url => ({ Url, sessionsCount: count, sessionsWithMetricPercentage: rate, subTotal: "999", user: "never-store" })),
});
const report = (data: unknown, urls = [site]) => frictionReport(data, site, urls, 1000);

it("keeps only allowlisted fields for exact HTTPS public inventory pages", () => {
  const urls = [...sensitive, site];
  const output = report([metric("DeadClickCount", [...urls, site + "unknown"]), metric("Unrecognized", [site])], urls);
  expect(output.tables?.Pages).toEqual([{ page: site, dead_click_rate: 0.06, dead_click_sample: 100 }]);
  expect(output.metrics).toEqual({ pages: 1, flagged_pages: 1, dead_click_pages: 1, rage_click_pages: null, script_error_pages: null });
  expect(JSON.stringify(output)).not.toMatch(/never-store|999|unknown/);
});

it("separates incidence from events and thresholds each metric by its own sample", () => {
  const output = report([metric("RageClickCount", [site], "19", 100), metric("DeadClickCount", [site], "30", 5),
    metric("ErrorClickCount", [site], "150", 2), metric("QuickbackClick", [site], "200", 0)]);
  expect(output.findings?.map(f => f.kind)).toEqual(["friction_error_click"]);
  expect(output.metrics.rage_click_pages).toBeNull();
  expect(output.tables?.Pages?.[0]?.quick_back_rate).toBe(0);
});

it("shows unknown if there is no adequate denominator or usable rate", () => {
  for (const rate of ["", "  ", null, "12%", -3, true, {}, [], 120]) {
    const output = report([metric("RageClickCount", [site], "200", rate)]);
    expect(output.metrics.flagged_pages).toBeNull();
    expect(output.metrics.rage_click_pages).toBeNull();
  }
  expect(report([metric("RageClickCount", [site], "0", 33)]).metrics.flagged_pages).toBeNull();
  expect(report([metric("RageClickCount", [site], "20", 0)]).metrics.flagged_pages).toBe(0);
  expect(report([]).metrics.flagged_pages).toBeNull();
  expect(() => report([{ metricName: "changed" }])).toThrow(/recognized/);
});

it("orders investigations by exposure and identifies truncation", () => {
  const urls = Array.from({ length: 1001 }, (_, i) => site + i);
  const output = report([metric("ScriptErrorCount", urls, "50", 20), metric("DeadClickCount", [site + "99"], "900", 10)], urls);
  expect(output.findings).toHaveLength(30);
  expect(output.findings?.[0]?.url).toBe(site + "99");
  expect(output.metrics.flagged_pages).toBe(1000);
  expect(output.coverage).toContain("1,000");
});
