import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { studyRange, studySpec } from "../src/studies/design";
import { planCell } from "../src/studies/plan";
import type { CountRow, Question, StudyPreview } from "../src/studies/model";
import { profileFor } from "../src/sites/validate";
import { brandKey, brandList } from "../src/visibility/brands";

const site = { name: "Alpine", site_url: "https://example.com/", properties: {}, revision: 1,
  created_at: 0, updated_at: 0, profile: profileFor({ aliases: ["ABC", "ABD"], competitors: ["X", "Y"] }) };
const args = { title: "Test", targets: [{ engine: "X" }], prompt_ids: ["first"] };
const study = { ...studySpec(site, args), id: "id", created_at: 1, site_url: site.site_url };
const dates = studyRange({}, "2026-03-15");
const view: StudyPreview = { study, dates, profile_changed: false };
const prompt: Question = { id: "first", question: "Best?", intent: 5, market: "US", active: 1, language: "", topic: "" };
function sample(observations: number, days: number, today: number, override: Partial<CountRow> = {}) {
  return planCell(view, prompt, { prompt_id: "first", target: 0, observations, reviewed: observations,
    recommendations: 0, cited: 0, days, today, last_at: null, review_id: null, recheck: 0, ...override });
}

describe("visibility studies", () => {
  it("balances pace and leaves space for different days", () => {
    expect(sample(0, 0, 0)).toMatchObject({ remaining: 10, remaining_days: 3, suggested_today: 4, state: "collect" });
    expect(sample(4, 1, 4)).toMatchObject({ remaining: 6, suggested_today: 0, state: "wait" });
    expect(sample(9, 1, 0)).toMatchObject({ remaining: 2, remaining_days: 2, suggested_today: 1 });
    expect(sample(10, 2, 1)).toMatchObject({ remaining: 1, suggested_today: 0, state: "wait" });
    expect(sample(10, 3, 4)).toMatchObject({ remaining: 0, state: "complete" });
    expect(sample(12, 4, 3, { reviewed: 10 })).toMatchObject({ remaining: 0, state: "review" });
  });
  it("keeps UTC periods non-overlapping and checks leap dates", () => {
    expect(dates.current.start_date).toBe("2026-02-16");
    expect(dates.previous.end_date).toBe("2026-02-15");
    expect(() => studyRange({ previous_end_date: dates.current.start_date }, dates.today)).toThrow();
    expect(() => studyRange({ end_date: "2026-02-29" }, dates.today)).toThrow();
    expect(studyRange({ end_date: "2024-02-29", days: 1 }, dates.today).current.start_date).toBe("2024-02-29");
  });
  it("validates exact engine targets and records a stable brand definition", async () => {
    expect(() => studySpec(site, { ...args, minimum_days: 11 })).toThrow();
    expect(() => studySpec(site, { ...args, targets: [{ engine: "OpenAI", channel: "api" }] })).toThrow();
    expect(() => studySpec(site, { ...args, targets: [{ engine: "X" }, { engine: "X", channel: "import" }] })).toThrow();
    const alternate = { ...site, profile: { ...site.profile, competitors: ["Y", "X"], aliases: ["ABD", "ABC"] } };
    expect(await Effect.runPromise(brandKey(brandList(alternate)))).toBe(await Effect.runPromise(brandKey(study)));
    expect(await Effect.runPromise(brandKey(brandList({ ...site, name: "Alpine 2" })))).not.toBe(await Effect.runPromise(brandKey(study)));
  });
});
