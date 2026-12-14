import { expect, it } from "vitest";
import { days, prior, range, rowsFor } from "../src/bing-ai/input";
import { paired, totals } from "../src/bing-ai/report";
import { records, suggest, table } from "../web/src/bing-ai/csv";

const site = "https://site.example.org/";
const period = { start_date: "2024-02-28", end_date: "2024-02-29" };

it("keeps adjacent periods inclusive across a leap day", () => {
  expect(days(range(period))).toBe(2);
  expect(prior(period)).toEqual({ start_date: "2024-02-26", end_date: "2024-02-27" });
  for (const input of ["2024-02-30","2024-02-27","2024-2-29","2088-01-01"]) expect(() => range({ ...period, end_date: input })).toThrow();
});

it("rejects foreign, out-of-prefix, duplicated or private URLs", () => {
  const one = { page: site + "plans", citations: 0 };
  for (const page of ["https://other.example.org/", site + "planstest", site + "plans#fragment", site + "plans?id=private", site + "plans/user%40email"])
    expect(() => rowsFor([{ ...one,page }],"pages",period,site,one.page)).toThrow(/row 1/);
  expect(() => rowsFor([one,one],"pages",period,site,site)).toThrow(/row 2/);
  expect(rowsFor([one],"pages",period,site,one.page)).toEqual([one]);
});

it("uses full daily coverage for totals and leaves unmatched counts unknown", () => {
  const daily = [{ date: period.start_date, citations: 4, cited_pages: 2 }, { date: period.end_date, citations: 12, cited_pages: 3 }];
  const pages = [{ page: site, citations: 105 }];
  expect(totals({ daily, pages },period)).toMatchObject({ citations: 16, average_cited_pages: 2.5 });
  expect(totals({ daily: daily.slice(0,1), pages },period).citations).toBeNull();
  const result = paired({ daily,pages },{ daily: [{ date: "2024-02-26", citations: 0 }] },period);
  expect(result.daily?.[0]?.change).toBe(4);
  expect(result.daily?.[1]?.change).toBeNull();
  expect(result.pages?.[0]?.prior_citations).toBeNull();
});

it("pairs queries by exact text and prohibits summing a mapping as a page total", () => {
  const now = rowsFor([{ query: "Cost?", citations: 13, topic: "Price", share: 0.26 }],"queries",period,site,site);
  expect(paired({ queries: now },{ queries: [{ query: "cost?", citations: 3 }] },period).queries?.[0]?.change).toBeNull();
  for (const invalid of [{ share: 105 }, { citations: "9" }, { intent: "test\rrow" }, { page: site }])
    expect(() => rowsFor([{ ...now[0], ...invalid }],"queries",period,site,site)).toThrow();
});

it("reads escaped spreadsheet labels, explicit percentages, grouping and trailing blanks", () => {
  const data = table('\uFEFF"Grounding Query","Total Citations",Citation Share,Intent\r\n"say ""studio, please""","1,240",15%,booking\r\n');
  expect(records(data,"queries",suggest(data.headers,"queries"),"iso")).toEqual([
    { query: 'say "studio, please"', citations: 1240, share: 0.15, intent: "booking" },
  ]);
  const daily = table("Day\tCitations\tCited pages\n1/3/2026\t15\t");
  const map = suggest(daily.headers,"daily");
  expect(records(daily,"daily",map,"mdy")).toEqual([{ date: "2026-01-03", citations: 15 }]);
  expect(records(daily,"daily",map,"dmy")).toEqual([{ date: "2026-03-01", citations: 15 }]);
});

it("rejects ambiguous mappings, malformed CSV and bare percentage numbers", () => {
  expect(() => table('pages,count\n"invalid,7')).toThrow(/quoted/);
  expect(() => table("page,count\na,b,4")).toThrow(/row 1/);
  const data = table("Query;Citations;Citations;Share\na;3;4;19");
  expect(() => records(data,"queries",suggest(data.headers,"queries"),"iso")).toThrow(/required/);
  expect(() => records(data,"queries",{ query: 0, citations: 1, share: 3 },"iso")).toThrow(/explicit/);
  expect(() => records(data,"queries",{ query: 0, citations: 0 },"iso")).toThrow(/once/);
});
