import { expect, it } from "vitest";
import { selectTraffic, trafficQuery, windowFor, siteInZone, publicPath, LIMIT } from "../src/traffic/request";
import { httpReport } from "../src/traffic/summary";
import { ruleFor, conditionState } from "../src/signals/monitoring";

const site = "https://blog.example.org/";
const hostname = "blog.example.org";
const zone = "https://example.org/";
const now = Date.parse("2026-12-30T03:05:00Z") / 1000;
const selected = { ...windowFor({ hours: 3 },now), site, paths: ["/plans"], page: "" };
const row = (status: number, count: number, dimensions: Record<string,unknown> = {}) => ({
  dimensions:{ clientRequestHTTPHost:hostname,edgeResponseStatus:status,...dimensions },
  count, sum:{ edgeResponseBytes:count * 10 }, avg:{ sampleInterval:2 },
});
const current = [row(200,41),row(404,3),row(503,4),row(301,1),row(304,2),row(429,11),row(410,1)];
const fixture = { current, previous:[row(200,70)], cache:[row(200,44,{ cacheStatus:"hit" })],
  hourly: [row(200,36,{ datetimeHour:selected.start }),row(503,4,{ datetimeHour:selected.start })],
  pages:[row(404,3,{clientRequestPath:"/plans"}),row(503,4,{clientRequestPath:"/plans"})] };

it("uses complete UTC hours with a disjoint previous period and a bounded lookback", () => {
  expect(selected).toMatchObject({ start:"2026-12-30T00:00:00Z", prior:"2026-12-29T21:00:00Z", end:"2026-12-30T03:00:00Z" });
  expect(windowFor({},now).hours).toBe(24);
  for (const args of [{ hours:0 },{ hours:25 },{ hours:2.5 },{ until:now },{ until:now-1 },{until:now-29*86400}])
    expect(() => windowFor(args,now)).toThrow();
});

it("binds the exact hostname inside a granted zone and rejects sensitive or ambiguous URLs", () => {
  expect(siteInZone(zone,hostname)).toBe(site);
  expect(siteInZone(zone,"example.org")).toBe(zone);
  for (const h of ["notexample.org","example.org.evil.test","*.example.org","https://example.org/","long.example.org:1234"])
    expect(() => siteInZone(zone,h)).toThrow();
  for (const path of ["id?token=123","private#email","/@store", "user%40example.org","/child.test","?","p".repeat(701)])
    expect(() => publicPath(site+path,site)).toThrow();
  expect(() => selectTraffic(site,{url:zone})).toThrow();
  expect(publicPath(site+"plans",site)).toBe("/plans");
});

it("filters all query branches by host and pushes the public path allowlist into the provider query", () => {
  const { query, variables } = trafficQuery("a".repeat(32),selected);
  expect(query).not.toContain("plans");
  expect(query).not.toMatch(/userAgent|Referer|RequestScheme|clientIP/);
  for (const filter of Object.values(variables))
    expect(filter).toMatchObject({clientRequestHTTPHost:hostname,requestSource:"eyeball"});
  expect(variables.pages).toMatchObject({ clientRequestPath_in: ["/plans"] });
  expect(variables.previous.datetime_lt).toBe(variables.current.datetime_geq);
  const one = trafficQuery("b".repeat(32),{ ...selected, page:"/plans", paths:[] });
  expect(one.variables).not.toHaveProperty("pages");
  expect(one.variables.current.clientRequestPath).toBe("/plans");
  expect(one.variables.previous.clientRequestPath).toBe("/plans");
});

it("keeps rates, response classes, cache and status independent while preserving gaps", () => {
  const report = httpReport(fixture,selected);
  expect(report.metrics).toMatchObject({requests:63,server_errors:4,server_error_rate:4/63,client_errors:15,missing:4,throttled:11,redirects:1,bytes:630});
  expect(report.previous?.requests).toBe(70);
  expect(report.tables?.Hourly).toHaveLength(3);
  expect(report.tables?.Hourly?.[0]).toMatchObject({requests:40,server_errors:4,hour_utc:"2026-12-30T00:00"});
  expect(report.tables?.Hourly?.[1]?.requests).toBeNull();
  expect(report.tables?.Status?.[0]).toMatchObject({average_sample_interval:2});
  expect(report.tables?.Cache?.[0]).toMatchObject({cache:"hit",requests:44});
  expect(report.tables?.Pages).toMatchObject([{page:site+"plans",requests:7,missing:3}]);
  expect(report.findings?.map(f=>f.kind)).toEqual(["http_server","http_server","http_missing","http_rate"]);
  expect(report.findings?.find(f=>f.kind==="http_missing")?.url).toBe(site+"plans");
});

it("keeps empty results unknown, supports adjacent-window alerts and omits capped detail tables", () => {
  const empty = httpReport({ current:[],previous:[],hourly:[],cache:[],pages:[] },selected);
  expect(empty.metrics.requests).toBeNull();
  expect(empty.findings).toHaveLength(0);
  const rule = ruleFor("http",{condition:"drop_percent",threshold:10,metric:"requests"});
  const meta = { id:"test",source:"http" as const,captured_at:now,day:"2026-12-30" };
  expect(conditionState(rule,{ ...meta,...empty })).toBe("unknown");
  const capped = httpReport({ ...fixture,pages:Array(LIMIT).fill(fixture.pages[0]) },selected);
  expect(capped.coverage).toMatch(/limit/);
  expect(capped.tables?.Pages).toHaveLength(0);
  expect(conditionState(rule,{ ...meta,...capped })).toBe("triggered");
});

it("discards out-of-scope, partial and malformed provider data", () => {
  for (const bad of [
    { current:[row(200,2,{clientRequestHTTPHost:"sibling.example.org"})] },
    { current:[row(200,-1)] }, { previous:Array(LIMIT).fill(row(200,1)) }, { cache:null },
    { pages:[row(200,1,{clientRequestPath:"/private"})] },
    { hourly:[row(200,1,{datetimeHour:selected.end})] },
    { cache:[row(200,1,{cacheStatus:"https://fake.org"})] },
  ]) expect(() => httpReport({ ...fixture,...bad },selected)).toThrow(/incomplete/);
});
