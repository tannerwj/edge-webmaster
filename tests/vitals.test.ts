import * as Effect from "effect/Effect";
import { describe, it, expect } from "vitest";
import { fieldReport } from "../src/signals/field-report";
import { history } from "../src/signals/vitals";

const day = (i: number) => ({ year: 2026, month: 6, day: i });
const collectionPeriods = [1, 8, 15, 22].map(i => ({ firstDate: day(i), lastDate: day(i + 6) }));
const series = (...p75s: unknown[]) => ({ percentilesTimeseries: { p75s } });
const data = { collectionPeriods, metrics: {
  largest_contentful_paint: series(2499, 2500, 2501, 3000),
  interaction_to_next_paint: series(null, 200, "NaN", 150),
  cumulative_layout_shift: series("0.08", "0.10", 0.15, 0.05),
} };

describe("real-user field reports", () => {
  it("preserves zeros and gaps and requires all three metrics to declare a good result", () => {
    const rows = history(data);
    expect(rows.map(r => r.assessment)).toEqual(["Incomplete", "Good", "Above target", "Above target"]);
    expect(rows[2]?.inp_ms).toBeNull();
    expect(history({ ...data, metrics: { cumulative_layout_shift: series(0, null, "", -1) } }).map(r => r.cls)).toEqual([0, null, null, null]);
  });
  it("selects the most recent equal-length non-overlapping period", async () => {
    const origin = "https://example.org";
    const periods = [1, 3, 8, 10].map(i => ({ firstDate: day(i), lastDate: day(i + 6) }));
    const result = await Effect.runPromise(fieldReport(<T>(_name: string, args: Record<string, unknown> = {}) =>
      Effect.succeed({ ...data, collectionPeriods: periods, key: { origin, formFactor: args.form_factor } } as T), origin + "/"));
    expect(result.previous?.desktop_lcp_ms).toBe(2500);
    expect(result.metrics.phone_lcp_ms).toBe(3000);
    expect(result.findings?.length).toBe(2);
    expect(result.coverage).toContain("2026-06-03");
  });
  it("refuses fallback to origins or different hosts", async () => {
    const run = <T>() => Effect.succeed({ ...data, key: { origin: "https://example.org", formFactor: "PHONE" } } as T);
    await expect(Effect.runPromise(fieldReport(run, "https://example.org/", "https://example.org/path"))).rejects.toThrow(/target/);
    await expect(Effect.runPromise(fieldReport(run, "https://other.example.org/"))).rejects.toThrow(/target/);
    const mobileOnly = await Effect.runPromise(fieldReport(run, "https://example.org/"));
    expect(mobileOnly.tables?.Desktop).toBeUndefined();
    expect(mobileOnly.coverage).toContain("Desktop");
  });
});
