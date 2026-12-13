import { describe, expect, it } from "vitest";
import type { Summary } from "../src/signals/model";
import { conditionState, nextDue, ruleFor, thresholdFinding, type Watch } from "../src/signals/monitoring";

const report: Summary = { id: "snapshot", source: "search", day: "2026-12-12", captured_at: 1000,
  coverage: "", period: "Recent", metrics: { clicks: 40, ctr: .02 }, previous: { clicks: 50, ctr: 0 } };
const rule = ruleFor("search", { metric: "clicks", condition: "drop_percent", threshold: 20 });
const watch: Watch = { id: "id", source: "search", every_days: 1, rule, last_attempt: null, last_failure: null,
  due_at: 0, due: true, state: "triggered" };

describe("report monitors", () => {
  it("uses UTC days, respects outstanding leases and handles first collection", () => {
    expect(nextDue(86401, 2, 0)).toBe(259200);
    expect(nextDue(172799, 2, 0)).toBe(259200);
    expect(nextDue(undefined, 1, 0)).toBe(0);
    expect(nextDue(172799, 1, 300000)).toBe(300000);
  });
  it("distinguishes a missing value from zero and skips a zero denominator", () => {
    expect(conditionState(rule)).toBe("unknown");
    expect(conditionState(rule, { ...report, metrics: { clicks: null } })).toBe("unknown");
    expect(conditionState(rule, { ...report, metrics: { clicks: 0 } })).toBe("triggered");
    expect(conditionState({ ...rule!, metric: "ctr" }, report)).toBe("unknown");
    expect(conditionState(null, report)).toBe("off");
  });
  it("compares the exact threshold using a matching period", () => {
    expect(conditionState(rule, report)).toBe("triggered");
    expect(conditionState({ ...rule!, threshold: 21 }, report)).toBe("clear");
    expect(conditionState({ ...rule!, condition: "rise_percent" }, report)).toBe("clear");
    expect(conditionState({ metric: "ctr", condition: "below", threshold: .02 }, report)).toBe("clear");
    expect(conditionState({ metric: "ctr", condition: "above", threshold: .01 }, report)).toBe("triggered");
    expect(thresholdFinding(watch, report)[0]?.evidence).toContain("40 vs 50");
    expect(thresholdFinding({ ...watch, state: "clear" }, report)).toEqual([]);
  });
  it("rejects invalid metrics, unsupported comparisons and ambiguous percentages", () => {
    expect(() => ruleFor("google_ai", { ...rule, metric: "position" })).toThrow();
    expect(() => ruleFor("crawl", { ...rule, metric: "requests" })).toThrow();
    expect(() => ruleFor("search", { metric: "ctr", threshold: 4, condition: "above" })).toThrow();
    expect(() => ruleFor("search", { ...rule, threshold: 0 })).toThrow();
    expect(() => ruleFor("search", { ...rule, threshold: 104 })).toThrow();
  });
});
