import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleApi } from "../src/api";
import { HttpClient } from "../src/effects/http";
import { inspectPages } from "../src/pages/checks";
import { dnsProof } from "../src/packs/gsc-proof";
import { realtime } from "../src/packs/ga4";
import { gscPack } from "../src/packs/gsc";
import { cachePut, getCredential, putCredential } from "../src/creds";
import { sessionCookieValue } from "../src/prefs";
import { googleAccessToken, invalidateGoogleTokenCache, withGoogleSession } from "../src/google";
import type { ToolCtx } from "../src/registry";
import { analyticsRows } from "../src/signals/acquisition";
import { discoveryTool } from "../src/sites/discover";
import { refreshReports } from "../src/signals/store";
import { watchTools } from "../src/signals/watches";

const site_url = "https://reports.example.org/";
const search = { site_url, sources: ["search"] };
let db: DatabaseSync;
let ctx: ToolCtx;
let credentials = 0;

// Exercise the actual cache, daily upsert and monitor lease SQL.
function prepare(sql: string) {
  const stmt = db.prepare(sql);
  let params = {};
  return {
    bind(...values: unknown[]) {
      params = Object.fromEntries(values.map((v, i) => ["?" + (i + 1), v]));
      return this;
    },
    async first() {
      if (sql.includes("FROM settings")) credentials++;
      return stmt.get(params) ?? null;
    },
    async all() {
      if (sql.includes("FROM settings")) credentials++;
      return { results: stmt.all(params) };
    },
    async run() { return { meta: stmt.run(params) }; },
  };
}

beforeEach(async () => {
  invalidateGoogleTokenCache();
  db = new DatabaseSync(":memory:");
  for (const name of ["0001_init", "0005_sites", "0006_reports", "0009_site_monitors", "0010_pages"]) {
    db.exec(readFileSync("migrations/" + name + ".sql", "utf8"));
  }
  db.prepare("INSERT INTO sites (site_url,name,profile,properties,created_at,updated_at) VALUES (?,'Test','{}',?,0,0)")
    .run(site_url, JSON.stringify({ gsc: "sc-domain:example.org", ga4: "321" }));
  const env = { DEPLOYMENT_SECRET: "test-only", DB: { prepare } as unknown as D1Database };
  ctx = { env, scope: "write", tokenId: "dashboard" };
  await Effect.runPromise(putCredential(env, "google_oauth_client", { client_id: "test", client_secret: "test" }));
  await Effect.runPromise(putCredential(env, "google_oauth_tokens", { refresh_token: "test" }));
  credentials = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  invalidateGoogleTokenCache();
  db.close();
});

type Query = { startDate: string; dimensions: string[] };

function upstream(respond?: (input: Query) => Response | undefined) {
  const counts = { mints: 0, reads: 0 };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "https://oauth2.googleapis.com/token") {
      counts.mints++;
      return Response.json({ access_token: "fixture", expires_in: 3600 });
    }
    counts.reads++;
    if (url.startsWith("https://analyticsdata.googleapis.com/")) return Response.json({ rows: [] });
    expect(url).toMatch(/searchAnalytics\/query$/);
    const input: Query = JSON.parse(init.body as string);
    const keys = input.dimensions.map(name => name === "page" ? site_url : name === "date" ? input.startDate : "example");
    return respond?.(input) ?? Response.json({ rows: [{ keys, clicks: 19, impressions: 150, position: 5 }] });
  });
  return counts;
}

const saved = () => db.prepare("SELECT * FROM site_reports WHERE source='search'").get();

async function testConnection(client: typeof fetch) {
  const env = { ...ctx.env, SETUP_TOKEN: "test-login" };
  const path = "/api/connectors/google-search-console/test";
  const cookie = "ew_setup=" + await Effect.runPromise(sessionCookieValue(env));
  const req = new Request("https://local.example" + path, { method: "POST", headers: { cookie } });
  const work = handleApi(req, env, {} as ExecutionContext, path);
  const res = await Effect.runPromise(Effect.provideService(work, HttpClient, client));
  expect(res.status).toBe(200);
  return res.json();
}

describe("public verification diagnostics", () => {
  it("identifies propagation without forwarding any record or token to the caller", async () => {
    const name = "reports.example.org";
    const txt = (data:string) => ({type:16,name:name+".",data});
    const expected = "google-site-verification=private";
    const lookup = (body:object) => {
      const client: typeof fetch = async (url,init) => {
        expect(url).toBe("https://dns.google/resolve?name="+name+"&type=TXT");
        expect(new Headers(init?.headers).has("authorization")).toBe(false);
        return Response.json(body);
      };
      return Effect.runPromise(Effect.provideService(dnsProof(name,Effect.succeed(expected)),HttpClient,client));
    };
    const good = await lookup({Status:0,Answer:[txt('"google-site-verification=" "private"'),txt("private mail settings")]});
    expect(good).toMatchObject({status:"matches",proof_found:true,txt_count:2,google_txt_count:1});
    expect(JSON.stringify(good)).not.toContain("private");
    const wrong = await lookup({Status:0,Answer:[txt(expected+"-other"),{...txt(expected),name:"different.example.org."}]});
    expect(wrong).toMatchObject({status:"mismatch",proof_found:false,txt_count:1});
    expect(JSON.stringify(wrong)).not.toContain("private");
    expect(await lookup({Status:3})).toMatchObject({status:"missing",proof_found:false,txt_count:0});
    for (const body of [{Status:2},{Status:0,Answer:{}},{Status:0,TC:true},{}])
      expect(await lookup(body)).toMatchObject({status:"unknown",proof_found:null});
  });
});

describe("Google connection checks", () => {
  it("keeps a newer sign-in when an earlier check fails after reconnecting", async () => {
    const started = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<Response>();
    const check = testConnection(async () => {
      started.resolve();
      return pending.promise;
    });
    await started.promise;
    const replacement = { refresh_token: "replacement" };
    await Effect.runPromise(putCredential(ctx.env, "google_oauth_tokens", replacement));
    pending.resolve(Response.json({ error: "invalid_grant" }, { status: 400 }));
    const result = await check;
    expect(await Effect.runPromise(getCredential(ctx.env, "google_oauth_tokens"))).toEqual(replacement);
    expect(result).toMatchObject({ ok: false, status: "configured" });
  });

  it("never disconnects an account based on the text of a temporary failure", async () => {
    const result = await testConnection(async () => Response.json({ error: "invalid_grant" }, { status: 503 }));
    expect(result).toMatchObject({ ok: false, status: "error" });
    expect(await Effect.runPromise(getCredential(ctx.env, "google_oauth_tokens"))).toEqual({ refresh_token: "test" });
  });

  it("reads one consistent settings snapshot for a connection check", async () => {
    const result = await testConnection(async url => Response.json(
      url === "https://oauth2.googleapis.com/token" ? { access_token: "test" } : { siteEntry: [] }));
    expect(result).toMatchObject({ ok: true, status: "connected" });
    expect(credentials).toBe(1);
  });
});

// Hold the first wave until three requests have really started. No timer races.
function overlap() {
  const firstThree = Promise.withResolvers<void>();
  let inFlight = 0, peak = 0;
  return {
    async enter() {
      peak = Math.max(peak, ++inFlight);
      if (inFlight === 3) firstThree.resolve();
      await firstThree.promise;
      inFlight--;
    },
    get peak() { return peak; },
  };
}

describe("Google report execution", () => {
  it("runs independent review queries together while sharing credentials with the sitemap read", async () => {
    const calls = overlap();
    let queries = 0, mints = 0;
    const client: typeof fetch = async (url, init) => {
      if (url === "https://oauth2.googleapis.com/token") {
        mints++;
        return Response.json({ access_token: "fixture" });
      }
      await calls.enter();
      if (typeof url === "string" && url.endsWith("/sitemaps")) return Response.json({ sitemap: [{ path: "posts" }] });
      queries++;
      const { dimensions }: Query = JSON.parse(init!.body as string);
      const keys = dimensions.map(name => name === "page" ? site_url : "test");
      return Response.json({ rows: [{ keys, clicks: 12, impressions: 42 }] });
    };
    const tool = gscPack.tools.find(t => t.name === "gsc_performance_review")!;
    const result = await Effect.runPromise(Effect.provideService(tool.handler(ctx, { site_url }), HttpClient, client));
    expect(result).toMatchObject({
      current: { clicks: 12 }, previous: { impressions: 42 }, sitemaps: [{ path: "posts" }],
      top_queries: [{ keys: ["test"] }], top_pages: [{ keys: [site_url] }],
    });
    expect({ mints, credentials, queries, peak: calls.peak }).toEqual({ mints: 1, credentials: 2, queries: 4, peak: 3 });
  });

  it.each(["provider", "workspace"])("shares credentials across %s inspections without repeating a failed inspection", async kind => {
    const urls = ["a", "b", "c"].map(path => site_url + path);
    const seen: string[] = [];
    const client: typeof fetch = async (url, init) => {
      if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "fixture" });
      const { inspectionUrl } = JSON.parse(init!.body as string);
      seen.push(inspectionUrl);
      if (inspectionUrl === urls[1]) return new Response(null, { status: 503 });
      return Response.json({ inspectionResult: { indexStatusResult: { verdict: "PASS" } } });
    };
    const tool = gscPack.tools.find(t => t.name === "gsc_batch_inspect")!;
    const work = kind === "provider" ? tool.handler(ctx, { site_url, urls }) : inspectPages(ctx, { site_url, urls, providers: ["gsc"] });
    const result = await Effect.runPromise(Effect.provideService(work, HttpClient, client));
    expect(result).toMatchObject({ results: [{ url: urls[0] }, { url: urls[1], error: expect.stringContaining("503") }, { url: urls[2] }] });
    expect(seen).toEqual(urls);
    expect(db.prepare("SELECT count(*) AS n FROM site_page_checks").get()?.n).toBe(kind === "provider" ? 0 : 2);
    expect(credentials).toBe(2);
  });

  it("shares the Google session across discovery and keeps successful stream checks in order", async () => {
    let mints = 0;
    const calls = overlap();
    const client: typeof fetch = async input => {
      if (typeof input !== "string") throw new Error("Expected a provider URL");
      const url = input;
      if (url.includes("oauth2.googleapis.com")) {
        mints++;
        return Response.json({ access_token: "fixture" });
      }
      if (url.endsWith("/sites")) return Response.json({ siteEntry: [] });
      if (url.includes("/accountSummaries")) {
        const propertySummaries = [5, 4, 3, 2, 1].map(id => ({ property: "properties/" + id }));
        return Response.json({ accountSummaries: [{ propertySummaries }] });
      }
      const id = url.match(/properties\/(\d+)\/dataStreams/)?.[1];
      await calls.enter();
      if (id === "2") return new Response(null, { status: 403 });
      return Response.json({ dataStreams: [{ type: "WEB_DATA_STREAM", webStreamData: { defaultUri: site_url } }] });
    };
    const work = discoveryTool.handler(ctx, { providers: ["gsc", "ga4"] });
    const result = await Effect.runPromise(Effect.provideService(work, HttpClient, client));
    expect(result).toMatchObject({
      candidates: [{ matches: ["1", "3", "4", "5"].map(property => ({ property })) }],
      sources: [{ status: "listed" }, { status: "partial" }],
    });
    expect({ mints, credentials, peak: calls.peak }).toEqual({ mints: 1, credentials: 3, peak: 3 });
  });

  it("keeps the last good daily snapshot and retries the invalid page instead of caching it", async () => {
    upstream();
    const first = (await Effect.runPromise(refreshReports(ctx, search))).results[0]!.report!;
    expect(first.metrics.clicks).toBe(19);
    const previous = saved();
    db.exec("DELETE FROM response_cache");
    const bad = vi.fn(() => new Response("<html>private upstream error</html>"));
    upstream(q => q.startDate === first.period.slice(0, 10) && q.dimensions.length === 0 ? bad() : undefined);
    const invalid = (await Effect.runPromise(refreshReports(ctx, search))).results[0]!;
    expect(bad).toHaveBeenCalledOnce();
    expect(invalid.error).toBeTruthy();
    expect(invalid.error).not.toContain("private");
    expect(saved()).toEqual(previous);
    const counts = upstream();
    expect((await Effect.runPromise(refreshReports(ctx, search))).results[0]!.report?.metrics.clicks).toBe(19);
    expect(counts.reads).toBeGreaterThan(0);
  });

  it("leaves a failed monitor eligible for recovery after its cooldown", async () => {
    const tool = (name: string) => watchTools.find(t => t.name === "sites_" + name)!;
    await Effect.runPromise(tool("set_monitor").handler(ctx, { site_url, source: "search", every_days: 1 }));
    upstream(() => Response.json({ rows: [{ clicks: "missing impressions" }] }));
    await Effect.runPromise(tool("refresh_due").handler(ctx, search));
    expect(saved()).toBeUndefined();
    const monitor = db.prepare("SELECT last_failure, lease_until-last_attempt AS delay FROM site_monitors").get()!;
    expect(monitor.last_failure).toBeTruthy();
    expect(Number(monitor.delay)).toBeGreaterThanOrEqual(900);
    db.exec("UPDATE site_monitors SET lease_until=0");
    upstream(() => Response.json({ rows: [] }));
    await Effect.runPromise(tool("refresh_due").handler(ctx, search));
    expect(JSON.parse(String(saved()?.summary)).metrics.clicks).toBeNull();
    expect(db.prepare("SELECT last_failure FROM site_monitors").get()?.last_failure).toBeNull();
  });

  it.each([["search", 6], ["google_ai", 4], ["analytics", 4]] as const)(
    "shares token acquisition within a cold %s report", async (source, reads) => {
      const counts = upstream();
      const result = await Effect.runPromise(refreshReports(ctx, { site_url, sources: [source] }));
      expect(result.results[0]!.error).toBeUndefined();
      expect(counts).toEqual({ reads, mints: 1 });
      expect(credentials).toBe(2);
    },
  );

  it.each([
    null, [], {}, { error: { message: "private diagnostic" } }, { rows: "bad" }, { rows: null },
    { rows: [{ clicks: 10 }] }, { rows: [{ clicks: 0, impressions: 3, position: "bad" }] },
    { rows: [{ clicks: 0, impressions: 3, keys: [false] }] },
    { rows: [{ clicks: 0, impressions: 3, keys: [""] }] },
    { rows: [{ clicks: -1, impressions: 3, keys: ["q"] }] },
    { rows: [{ clicks: 0, impressions: 3, ctr: 90, keys: ["q"] }] },
    { rows: [{ clicks: 0, impressions: 3, keys: [] }] },
  ])("rejects malformed results without poisoning the cache (%j)", async body => {
    const tool = gscPack.tools.find(t => t.name === "gsc_query_search_analytics")!;
    const read = () => tool.handler(ctx, { site_url, dimensions: ["query"] });
    upstream(() => Response.json(body));
    await expect(Effect.runPromise(read())).rejects.toThrow(/invalid/i);
    expect(db.prepare("SELECT * FROM response_cache").get()).toBeUndefined();
    const counts = upstream(() => Response.json({ responseAggregationType: "byProperty" }));
    expect(await Effect.runPromise(read())).toMatchObject({ rows: [], row_count: 0 });
    expect(await Effect.runPromise(read())).toMatchObject({ rows: [], cached: true });
    expect(counts.reads).toBe(1);
  });

  it("ignores pre-migration entries and validates the second page before returning any rows", async () => {
    const tool = gscPack.tools.find(t => t.name === "gsc_query_search_analytics")!;
    const args = { site_url, start_date: "2026-09-01", end_date: "2026-09-05", row_limit: 25001, dimensions: ["query"] };
    const key = JSON.stringify(["gsc", "fixture", args.start_date, args.end_date, args]);
    await Effect.runPromise(cachePut(ctx.env, key, JSON.stringify({ rows: [], row_count: 0 }), 300));
    const row = { keys: ["example"], clicks: 1, impressions: 15 };
    const page = vi.fn().mockImplementationOnce(() => Response.json({ rows: Array(25000).fill(row) }))
      .mockImplementationOnce(() => new Response("private invalid page"));
    const counts = upstream(page);
    await expect(Effect.runPromise(tool.handler(ctx, args))).rejects.toThrow(/invalid/);
    expect(counts.reads).toBe(2);
    expect(db.prepare("SELECT count(*) AS count FROM response_cache").get()?.count).toBe(1);
  });

  it.each([
    "{", "null", JSON.stringify({ site_url, rows: [{ clicks: 5 }], row_count: 1 }),
    JSON.stringify({ site_url, rows: [], row_count: 1 }),
    JSON.stringify({ site_url: "https://other.example.org/", rows: [], row_count: 0 }),
  ])("refetches a damaged cache entry and replaces it with validated data (%s)", async body => {
    const tool = gscPack.tools.find(t => t.name === "gsc_query_search_analytics")!;
    const read = () => Effect.runPromise(tool.handler(ctx, { site_url, dimensions: ["query"] }));
    const counts = upstream();
    const first = await read();
    expect(db.prepare("UPDATE response_cache SET body=?").run(body).changes).toBe(1);
    expect(await read()).toEqual(first);
    expect(await read()).toMatchObject({ cached: true, rows: [{ clicks: 19 }] });
    expect(counts.reads).toBe(2);
  });

  it("rejects a page that exceeds the requested row limit", async () => {
    const tool = gscPack.tools.find(t => t.name === "gsc_query_search_analytics")!;
    const row = { keys: ["query"], clicks: 1, impressions: 2 };
    upstream(() => Response.json({ rows: [row, row] }));
    const work = tool.handler(ctx, { site_url, row_limit: 1, dimensions: ["query"] });
    await expect(Effect.runPromise(work)).rejects.toThrow(/invalid report/);
    expect(db.prepare("SELECT * FROM response_cache").get()).toBeUndefined();
  });

  it("limits all six nested reads together and interrupts stalled siblings on a bad page", async () => {
    const ready = Promise.withResolvers<void>();
    let started = 0;
    let aborted = 0;
    const client: typeof fetch = async (url, init) => {
      if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "fixture" });
      const n = ++started;
      if (n === 3) ready.resolve();
      if (n === 1) {
        await ready.promise;
        return new Response("<html>not data</html>");
      }
      return new Promise<Response>((_, reject) => {
        init!.signal!.addEventListener("abort", () => { aborted++; reject(new Error("cancelled")); });
      });
    };
    const outcome = await Effect.runPromise(Effect.provideService(refreshReports(ctx, search), HttpClient, client));
    expect(outcome.results[0]?.error).toMatch(/invalid/);
    expect(started).toBe(3);
    expect(aborted).toBe(2);
    expect(saved()).toBeUndefined();
  });

  it("distinguishes a genuine empty GA4 result from inconsistent counts and metric headers", async () => {
    const range = { start_date: "2026-09-01", end_date: "2026-09-05" };
    const read = (body: object) => {
      const client: typeof fetch = async url => Response.json(
        url === "https://oauth2.googleapis.com/token" ? { access_token: "fixture" } : body);
      const work = analyticsRows(ctx, "321", "reports.example.org", range, [], 1);
      return Effect.runPromise(Effect.provideService(work, HttpClient, client));
    };
    const metricHeaders = [{ name: "sessions" }, { name: "keyEvents" }];
    const row = { metricValues: [{ value: "19" }, { value: "1.5" }] };
    const totals = { kind:"analyticsData#runReport", metadata:{currencyCode:"USD",timeZone:"America/Denver"} };
    expect(await read({ metricHeaders })).toEqual({ rows: [], capped: false });
    expect(await read(totals)).toEqual({rows:[],capped:false});
    const dimensioned = analyticsRows(ctx, "321", "reports.example.org", range, ["sessionSource"], 1);
    await expect(Effect.runPromise(Effect.provideService(dimensioned, HttpClient,
      async () => Response.json(totals)))).rejects.toThrow(/rows and count/);
    expect(await read({ metricHeaders, rows: [row], rowCount: 2 })).toEqual({
      rows: [{ sessions: 19, key_events: 1.5 }], capped: true,
    });
    for (const body of [
      { ...totals,rowCount:1 }, { ...totals,metadata:{} }, { ...totals,kind:"other" }, { metadata:totals.metadata },
      { rows: [], rowCount: 1 }, { rows: [row], rowCount: 0 }, { rowCount: "0" },
      { metricHeaders: [{}, {}] }, { metricHeaders: metricHeaders.toReversed(), rows: [row] },
      { rows: [row, row] }, {metadata:{emptyReason:"no events"},rows:[row]}, {metadata:{}}, {},
      {rows:[{metricValues:[{value:"-1"},{value:"0"}]}]},
    ]) await expect(read(body)).rejects.toThrow(/invalid report/);
  });

  it("archives a valid empty envelope, exposes the Pacific cutoff and keeps it on malformed retries", async () => {
    vi.setSystemTime(new Date("2027-01-02T00:09:28Z"));
    let reply: object = {kind:"analyticsData#runReport", metadata:{emptyReason:"private reason"}};
    const client: typeof fetch = async url => Response.json(
      url === "https://oauth2.googleapis.com/token" ? { access_token:"fixture" } : reply);
    const read = async () => (await Effect.runPromise(Effect.provideService(
      refreshReports(ctx,{site_url,sources:["analytics"]}),HttpClient,client))).results[0]!;
    const result = await read();
    expect(result.report).toMatchObject({
      metrics:{sessions:null,key_events:null,ai_sessions:null,ai_key_events:null},
      reporting:{status:"no_data", end_date:"2026-12-29",as_of:"2027-01-01",included_on:"2027-01-04"},
    });
    expect(result.report?.coverage).toContain("24–48 hours");
    expect(JSON.stringify(result)).not.toContain("private");
    const saved = () => db.prepare("SELECT * FROM site_reports WHERE source='analytics'").get();
    const prior = saved();
    expect(prior).toBeDefined();
    reply = {metadata:{emptyReason:"reason"},rowCount:5};
    expect((await read()).error).toContain("rows and count");
    expect(saved()).toEqual(prior);
  });

  it("limits Realtime to a unique, exact GA4 web stream across pages and rejects mismatched counts", async () => {
    const stream = (uri: string, id: string) => ({name:"properties/321/dataStreams/"+id,type:"WEB_DATA_STREAM",webStreamData:{defaultUri:uri}});
    let other = stream(site_url+"path","55");
    let target = stream(site_url,"22");
    let report: object = {rowCount:0};
    let history: object = {rowCount:0};
    let count = 0;
    const client: typeof fetch = async (url,init) => {
      if (url === "https://oauth2.googleapis.com/token") return Response.json({access_token:"test"});
      if (typeof url === "string" && url.startsWith("https://analyticsadmin.")) {
        return Response.json(url.includes("pageToken=more") ? {dataStreams:[target]} : {dataStreams:[other],nextPageToken:"more"});
      }
      const request = JSON.parse(init?.body as string);
      if (typeof url === "string" && url.endsWith("321:runReport")) {
        expect(request.dimensionFilter.andGroup.expressions.map((x:{filter:{stringFilter:{value:string}}})=>x.filter.stringFilter.value)).toEqual(["22",new URL(site_url).hostname]);
        expect(request.dateRanges[0].startDate).toBe("89daysAgo");
        expect(request.limit).toBe("1");
        expect(request.orderBys[0]).toEqual({dimension:{dimensionName:"dateHourMinute"},desc:true});
        return Response.json(history);
      }
      expect(url).toMatch(/321:runRealtimeReport$/);
      expect(request.dimensionFilter.filter).toEqual({fieldName:"streamId",stringFilter:{matchType:"EXACT",value:"22"}});
      count++;
      return Response.json(report);
    };
    const check = () => Effect.runPromise(Effect.provideService(realtime(ctx.env,"321",site_url),HttpClient,client));
    expect(await check()).toMatchObject({minutes:30,stream_id:"22",state:"no_recent_events",event_count:null,
      history:{state:"no_data",days:90,last_event_minute:null}});
    const past = (host:string) => ({rowCount:3,metadata:{timeZone:"America/Denver"},rows:[{
      dimensionValues:["22",host,"202612301107"].map(value=>({value})),metricValues:[{value:"1"}]}]});
    history=past(new URL(site_url).hostname);
    expect(await check()).toMatchObject({history:{state:"observed",last_event_minute:"2026-12-30T11:07",time_zone:"America/Denver"}});
    history=past("private.example");
    const mismatch=await check();
    expect(mismatch.history?.state).toBe("unavailable");
    expect(JSON.stringify(mismatch)).not.toContain("private.example");
    history={rowCount:0,metadata:{subjectToThresholding:true}};
    expect((await check()).history?.state).toBe("unavailable");
    report = {rows:[{dimensionValues:[{value:"99"}],metricValues:["3","5","2"].map(value=>({value}))}]};
    await expect(check()).rejects.toThrow(/did not confirm/);
    other = stream(site_url,"56");
    await expect(check()).rejects.toThrow(/Several matching/);
    other = stream("https://elsewhere.example.org/","57");
    target = stream("http://reports.example.org/","58");
    await expect(check()).rejects.toThrow(/No matching/);
    expect(count).toBe(5);
    expect(db.prepare("SELECT * FROM site_reports").all()).toEqual([]);
  });

  it("preserves existing monitor rules and restricts defaults to the granted reports", async () => {
    const method = (name:string,args:Record<string,unknown>) => Effect.runPromise(
      watchTools.find(t=>t.name==="sites_"+name)!.handler(ctx,{site_url,...args}));
    await method("set_monitor",{source:"search",every_days:11,rule:{metric:"clicks",condition:"below",threshold:9}});
    ctx.grants = {sites:[site_url],gsc:["sc-domain:example.org"]};
    expect(await method("setup_monitors",{})).toMatchObject({created:[],preserved:["search"]});
    ctx.grants.pagespeed = [];
    expect(await method("setup_monitors",{})).toMatchObject({created:["speed"],preserved:["search"]});
    const stored = db.prepare("SELECT source,every_days,rule FROM site_monitors ORDER BY source").all();
    expect(stored).toEqual([{source:"search",every_days:11,rule:expect.stringContaining("threshold")},{source:"speed",every_days:7,rule:null}]);
  });

  it("runs the other source even when GA4 has malformed metrics", async () => {
    const client: typeof fetch = async url => {
      if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "fixture" });
      if (typeof url === "string" && url.startsWith("https://analyticsdata.")) {
        return Response.json({ rows: [{ metricValues: [{ value: "private" }] }] });
      }
      return Response.json({ rows: [] });
    };
    const work = refreshReports(ctx, { site_url, sources: ["analytics", "search"] });
    const { results } = await Effect.runPromise(Effect.provideService(work, HttpClient, client));
    expect(results[0]?.error).toMatch(/invalid/);
    expect(results[0]?.error).not.toContain("private");
    expect(results[1]?.report).toBeDefined();
    expect(db.prepare("SELECT source FROM site_reports").all()).toEqual([{ source: "search" }]);
  });

  it("bounds a stalled report body while allowing the next source to complete", async () => {
    const started = Promise.withResolvers<void>();
    const cancel = vi.fn();
    const client: typeof fetch = async url => {
      if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "fixture" });
      if (typeof url === "string" && url.startsWith("https://analyticsdata.")) return Response.json({ rowCount: 0 });
      return new Response(new ReadableStream({ pull() { started.resolve(); }, cancel }, { highWaterMark: 0 }));
    };
    const check = Effect.gen(function* () {
      const work = refreshReports(ctx, { site_url, sources: ["search", "analytics"] });
      const task = yield* Effect.forkChild(work);
      yield* Effect.promise(() => started.promise);
      yield* TestClock.adjust(15_000);
      const { results } = yield* Fiber.join(task);
      expect(results[0]?.error).toMatch(/timed out/);
      expect(results[1]?.report).toBeDefined();
      expect(cancel).toHaveBeenCalled();
      expect(saved()).toBeUndefined();
    });
    await Effect.runPromise(check.pipe(Effect.provideService(HttpClient, client), Effect.provide(TestClock.layer())));
  });

  it("does not share a pending token across invocations or credential snapshots", async () => {
    const calls = Promise.withResolvers<void>();
    let count = 0;
    const client: typeof fetch = async () => {
      const token = "token-" + ++count;
      if (count === 2) calls.resolve();
      await calls.promise;
      return Response.json({ access_token: token });
    };
    const read = withGoogleSession(ctx.env, Effect.all([googleAccessToken(ctx.env), googleAccessToken(ctx.env)], { concurrency: 2 }));
    const values = await Effect.runPromise(Effect.provideService(Effect.all([read, read], { concurrency: 2 }), HttpClient, client));
    expect(values[0][0]).toBe(values[0][1]);
    expect(values[1][0]).toBe(values[1][1]);
    expect(values[0][0]).not.toBe(values[1][0]);
    expect(count).toBe(2);
    const empty = { ...ctx.env, credentialSnapshot: new Map<string, string>() };
    const isolated = withGoogleSession(ctx.env, Effect.andThen(googleAccessToken(ctx.env), googleAccessToken(empty)));
    await expect(Effect.runPromise(isolated)).rejects.toThrow(/not connected/);
  });

  it("shares a failed mint within the report and starts fresh on the next invocation", async () => {
    const client = vi.fn(async () => Response.json({ error: "private response" }, { status: 503 }));
    const result = await Effect.runPromise(Effect.provideService(refreshReports(ctx, search), HttpClient, client));
    expect(client).toHaveBeenCalledOnce();
    expect(result.results[0]?.error).toMatch(/refresh failed/);
    expect(result.results[0]?.error).not.toContain("private");
    const counts = upstream();
    expect((await Effect.runPromise(refreshReports(ctx, search))).results[0]?.report).toBeDefined();
    expect(counts.mints).toBe(1);
  });
});
