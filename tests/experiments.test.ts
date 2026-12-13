import { describe, expect, it } from "vitest";
import { design, experimentWindows } from "../src/experiments/design";
import { evaluate } from "../src/experiments/evaluate";
import type { Measurement, Plan, Sample } from "../src/experiments/model";
import type { Site } from "../src/sites/model";
import { profileFor } from "../src/sites/validate";

const site: Site = { name: "Alpine", site_url: "https://example.com/", properties: {}, revision: 1,
  created_at: 0, updated_at: 0, profile: profileFor({}) };
const input = { source: "search", title: "Trial", hypothesis: "Improve conversion", metric: "ctr",
  minimum_change: 2, days: 7, url: site.site_url + "plans", control_url: site.site_url + "help" };
const plan = design(site, input);
const sample = (value: number | null): Sample => ({ value, denominator: 1000, days: 7, observations: 1000 });
const data: Measurement = { primary: { before: sample(.04), after: sample(.07) },
  control: { before: sample(.08), after: sample(.09) }, warnings: [] };

describe("measurement design", () => {
  it("excludes the entire launch day and uses the source calendar around daylight saving time", () => {
    const launch = Date.parse("2026-03-09T06:55:00Z") / 1000;
    expect(experimentWindows(plan, launch - 200, launch)).toEqual({
      launch_day: "2026-03-08", retrospective: false, due_on: "2026-03-18",
      before: { start_date: "2026-03-01", end_date: "2026-03-07" },
      after: { start_date: "2026-03-09", end_date: "2026-03-15" },
    });
    const local: Plan = { ...plan, source: "visibility", time_zone: "UTC" };
    expect(experimentWindows(local, launch + 1, launch).due_on).toBe("2026-03-17");
    expect(experimentWindows(local, launch + 1, launch).retrospective).toBe(true);
  });
  it("requires comparable measurements, time zones and access-scoped URLs", () => {
    expect(() => design(site, { ...input, url: "https://other.example.com/" })).toThrow();
    expect(() => design(site, { ...input, source: "analytics", metric: "sessions" })).toThrow();
    expect(() => design(site, { ...input, source: "analytics", metric: "sessions", time_zone: "Nowhere" })).toThrow();
    expect(() => design(site, { ...input, metric: "position" })).toThrow();
    expect(() => design(site, { ...input, minimum_change: 0 })).toThrow();
    expect(() => design(site, { ...input, source: "visibility", metric: "mention_rate" })).toThrow();
    expect(() => design({ ...site, properties: { gsc: site.site_url + "blog/" } }, input)).toThrow();
  });
  it("subtracts control movement and uses percentage points for rates", () => {
    expect(evaluate(plan, data, 0, 1)).toMatchObject({ net_change: 2, verdict: "target_met" });
    expect(evaluate({ ...plan, minimum_change: 3 }, data, 0, 1).verdict).toBe("below_target");
    expect(evaluate({ ...plan, direction: "decrease" }, data, 0, 1).verdict).toBe("below_target");
    expect(evaluate(plan, data, 2, 1).warnings[0]).toMatch(/Other recorded/);
  });
  it("withholds conclusions for missing or undersampled measurements", () => {
    const missing = { ...data, control: { before: sample(null), after: sample(.99) } };
    expect(evaluate(plan, missing, 0, 1)).toMatchObject({ net_change: null, verdict: "inconclusive" });
    expect(evaluate({ ...plan, days: 10 }, data, 0, 1).verdict).toBe("inconclusive");
    const sparse = { primary: { before: { ...sample(0), observations: 2 }, after: sample(1) }, warnings: [] };
    expect(evaluate({ ...plan, source: "visibility" }, sparse, 0, 1).verdict).toBe("inconclusive");
  });
});
