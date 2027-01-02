import { onboardingResponse } from "./onboarding-provider.mjs";
const zone = "a".repeat(32);
const ruleset = "b".repeat(32);
const ruleId = "c".repeat(32);
const phase = "/rulesets/phases/http_request_firewall_custom/entrypoint";
const unrelatedRule = { id: "d".repeat(32), ref: "existing_rule", action: "skip" };
let crawlerRule;
const clarityCalls = new Map();

async function clarityResponse(init) {
  const token = new Headers(init.headers).get("authorization");
  if (init.redirect !== "manual" || !token?.startsWith("Bearer clarity-fixture-")) return new Response("secret diagnostic", { status: 403 });
  const used = 1 + (clarityCalls.get(token) ?? 0);
  clarityCalls.set(token, used);
  if (used > 1) return new Response("Duplicate export", { status: 429 });
  await new Promise(resolve => setTimeout(resolve, 80));
  const pages = ["https://new.example.com/", "https://studio.example.com/"].flatMap(root =>
    ["pricing", "calendar", "old", "pricing?email=never-store", "pricing#never-store", "private/never-store"].map(v => root + v));
  const rows = data => pages.map(Url => ({ Url, ...data, never: "never-store" }));
  return Response.json([
    { metricName: "Traffic", information: rows({ totalSessionCount: "250", totalBotSessionCount: "12" }) },
    { metricName: "DeadClickCount", information: rows({ sessionsCount: "200", sessionsWithMetricPercentage: 6.5, subTotal: "42" }) },
    { metricName: "RageClickCount", information: rows({ sessionsCount: "180", sessionsWithMetricPercentage: 1 }) },
    { metricName: "ScriptErrorCount", information: rows({ sessionsCount: "200", sessionsWithMetricPercentage: 5 }) },
    { metricName: "ScrollDepth", information: rows({ averageScrollDepth: "42" }) },
    { metricName: "Secret", information: rows({ referrer: "never-store" }) },
  ]);
}
function httpResponse({ variables: { current, previous, pages } }) {
  const host = current.clientRequestHTTPHost;
  const path = current.clientRequestPath;
  const paths = pages?.clientRequestPath_in;
  const filter = [current, previous, pages].filter(Boolean);
  const valid = ["traffic.example.com", "studio.example.com"].includes(host) &&
    filter.every(f => f.clientRequestHTTPHost === host && f.requestSource === "eyeball" && f.clientRequestPath === path) &&
    (!path || path === "/pricing") && (!pages || (paths.includes("/pricing") && !paths.some(p => /private|old|[?#@]|%40/.test(p)))) &&
    current.datetime_geq === previous.datetime_lt && (!pages || current.datetime_geq === pages.datetime_geq);
  if (!valid) return Response.json({ errors:[{message:"never-store"}] });
  const row = (count, edgeResponseStatus, keys = {}) => ({
    count, dimensions: { clientRequestHTTPHost:host, edgeResponseStatus, ...keys },
    sum: { edgeResponseBytes: count * 1500 }, avg: { sampleInterval: 1 }, never:"never-store",
  });
  const a = Date.parse(current.datetime_geq);
  const n = (Date.parse(current.datetime_lt)-a)/3600000;
  const hourly = Array.from({ length:n },(_,i) => {
    const datetimeHour = new Date(a+i*3600000).toISOString();
    const number = path ? 8 : 160 + (i*31)%89;
    return i === 4 ? [] : [row(number,200,{datetimeHour}),...(i ? [] : [row(8,502,{datetimeHour}),row(4,404,{datetimeHour})])];
  }).flat();
  const success = hourly.reduce((sum,r)=>sum+r.count,-12);
  const result = {
    current:[row(success,200),row(8,502),row(4,404)],previous:[row(Math.floor(success*1.2),200)],
    hourly,cache:[row(success,200,{cacheStatus:"hit"}),row(12,500,{cacheStatus:"dynamic"})],
    pages: paths ? [row(8,502,{clientRequestPath:"/pricing"}),row(4,404,{clientRequestPath:"/pricing"}),
      ...paths.map(p=>row(8*(n-1),200,{clientRequestPath:p}))] : undefined,
  };
  return Response.json({ data:{ viewer:{ zones:[result] } },errors:null });
}

let policy = { ai_bots_protection: "disabled", ai_training: "disabled", is_robots_txt_managed: true };
let feeds = [];
let crawlRates = Array(24).fill(5);
let searchBlocks = [];

// Imported only into the disposable local Worker by local.sh.
globalThis.fetch = async (input, init) => {
  const url = new URL(input);
  const onboard = onboardingResponse(url, init);
  if (onboard) return onboard;
  if (init?.redirect === "error") throw new TypeError("Workers requires follow or manual redirects");
  if (url.href === "https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays=1&dimension1=URL")
    return clarityResponse(init);
  if (url.href === "https://api.openai.com/v1/responses" || url.href === "https://api.perplexity.ai/v1/agent") {
    const data = JSON.parse(init.body);
    if (new Headers(init.headers).get("authorization") !== "Bearer local-engine-fixture" ||
        data.store !== false || data.input.includes("DO-NOT-SEND") || data.instructions.includes("DO-NOT-SEND") ||
        data.tools[0].type !== "web_search" || data.max_output_tokens > 2000 || init.redirect !== "manual") {
      throw new Error("Incorrect engine request");
    }
    if (data.model === "fail") return Response.json({ error: "secret provider diagnostics" }, { status: 429 });
    const openai = url.hostname === "api.openai.com";
    const source = "https://reviews.example.org/testing";
    if ((openai ? data.max_tool_calls : data.max_steps) !== 3) throw new Error("Missing budget");
    const search = openai ? { type: "web_search_call", action: { type: "search", queries: ["peak pricing"] } }
      : { type: "search_results", queries: ["peak pricing"], results: [{ id: 1, url: source }, { id: 2, url: "https://unused.example.org/" }] };
    return Response.json({ status: "completed", output: [search, { type: "message", role: "assistant", content: [
      { type: "output_text", text: "Peak is cheaper. Harbor has more features. [1]",
        annotations: openai ? [{ type: "url_citation", url: source }] : [] },
    ] }] });
  }
  if (url.href === "https://oauth2.googleapis.com/token") {
    const form = new URLSearchParams(init.body);
    const account = form.get("code") || form.get("refresh_token");
    return Response.json({ refresh_token: account, access_token: account, expires_in: 3600 });
  }
  if (url.href === "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect") {
    const { inspectionUrl } = JSON.parse(init.body);
    return Response.json({ inspectionResult: {
      indexStatusResult: { verdict: "NEUTRAL", coverageState: "Duplicate page", indexingState: "INDEXING_ALLOWED",
        pageFetchState: "SUCCESSFUL", googleCanonical: new URL("/other", inspectionUrl).href, userCanonical: inspectionUrl,
        lastCrawlTime: "2026-12-01T09:00:00Z", robotsTxtState: "ALLOWED" },
      richResultsResult: { verdict: "PASS" },
    } });
  }
  if (url.href === "https://www.googleapis.com/webmasters/v3/sites") {
    return Response.json({ siteEntry: [{ siteUrl: "sc-domain:example.com", permissionLevel: "siteOwner" }] });
  }
  if (url.hostname === "chromeuxreport.googleapis.com" && url.searchParams.get("key") === "crux-fixture" && init.redirect === "manual") {
    const { origin, url: page, formFactor, collectionPeriodCount: n } = JSON.parse(init.body);
    if (url.pathname.endsWith(":queryRecord")) return Response.json({ record: { key: { origin } } });
    if (url.pathname.endsWith(":queryHistoryRecord") && Boolean(origin) !== Boolean(page) && n <= 40) {
      if (page?.includes("/sparse")) return Response.json({ error: { status: "NOT_FOUND" } }, { status: 404 });
      const day = i => {
        const date = new Date(Date.UTC(2026, 11, 5 + i));
        return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
      };
      const collectionPeriods = Array.from({ length: n }, (_, i) => ({
        firstDate: day((i - n + 1) * 7 - 27), lastDate: day((i - n + 1) * 7),
      }));
      const series = (a, b) => ({ percentilesTimeseries: { p75s: Array.from({ length: n }, (_, i) => i === n - 1 ? b : a) } });
      const phone = formFactor === "PHONE";
      return Response.json({ record: { key: { origin, url: page, formFactor }, collectionPeriods, metrics: {
        largest_contentful_paint: series(2000, phone ? 3200 : 1800),
        cumulative_layout_shift: series("0.08", "0.09"),
        interaction_to_next_paint: series("NaN", phone ? 188 : null),
      } } });
    }
  }
  if (url.hostname === "www.googleapis.com" && url.pathname.endsWith("/runPagespeed")) {
    return Response.json({ id: url.searchParams.get("url"), lighthouseResult: {
      categories: { performance: { score: 0.69 } }, audits: { "largest-contentful-paint": { displayValue: "4.5 s" } },
    } });
  }
  if (url.hostname === "analyticsdata.googleapis.com" && /\/properties\/(321|643):runReport$/.test(url.pathname)) {
    const req = JSON.parse(init.body);
    const expressions = req.dimensionFilter.andGroup?.expressions;
    const filter = req.dimensionFilter.filter ?? expressions?.[0]?.filter;
    if (!filter || filter.fieldName !== "hostName" || filter.stringFilter.matchType !== "EXACT") throw new Error("Expected exact host filter");
    if (url.pathname.endsWith("/643:runReport")) {
      const empty = {kind:"analyticsData#runReport",metadata:{currencyCode:"USD",timeZone:"America/Denver"}};
      return Response.json(req.dimensions.length ? {...empty,metricHeaders:req.metrics,dimensionHeaders:req.dimensions} : empty);
    }
    const kind = req.dimensions[0]?.name;
    const row = (label, sessions, keyEvents) => ({
      dimensionValues: label ? [{ value: label }] : [], metricValues: [{ value: String(sessions) }, { value: String(keyEvents) }],
    });
    if (kind === "date") {
      const path = expressions?.[1]?.filter;
      if (expressions && (path.fieldName !== "landingPage" || !path.stringFilter.caseSensitive)) throw new Error("Expected exact GA4 landing page");
      const start = req.dateRanges[0].startDate;
      const after = start > "2026-09-15";
      const events = path?.stringFilter.value === "/control" ? 2 : after ? 5 : 1;
      return Response.json({ rows: Array.from({ length: 7 }, (_, i) =>
        row(new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10).replaceAll("-", ""), 100, events)) });
    }
    return Response.json({ rows: kind === "sessionSource" ? [row("google", 250, 19), row("chatgpt.com", 75, 12), row("fakechatgpt.com", 1, 1)]
      : kind === "landingPage" ? [row("/pricing", 125, 12), row("/calendar", 81, 6)] : [row("", 326, 32)] });
  }
  if (url.hostname === "analyticsadmin.googleapis.com" && url.pathname.endsWith("/accountSummaries")) {
    const actor = new Headers(init?.headers).get("authorization");
    if (actor === "Bearer multiple") {
      if (url.searchParams.get("pageToken")==="next") return Response.json({accountSummaries:[{account:"accounts/19",displayName:"Studio & Main"}]});
      return Response.json({accountSummaries:[{account:"accounts/15",displayName:"Catalog <Main>"}],nextPageToken:"next"});
    }
    if (actor === "Bearer partial") return url.searchParams.get("pageToken")
      ? new Response(null,{status:403}) : Response.json({accountSummaries:[{account:"accounts/15"}],nextPageToken:"next"});
    if (url.searchParams.get("pageSize") === "200") return Response.json({ accountSummaries: [{ propertySummaries: [
      { property: "properties/321", displayName: "Unrelated site name" },
      { property: "properties/322", displayName: "new.example.com" },
    ] }] });
    return Response.json({ accountSummaries: [{account:"accounts/15",displayName:"Catalog"}] });
  }
  if (url.hostname === "analyticsadmin.googleapis.com" && url.pathname.endsWith("/properties/321/dataStreams")) {
    return Response.json({ dataStreams: [
      { name: "properties/321/dataStreams/1", type: "WEB_DATA_STREAM",
        webStreamData: { defaultUri: "https://match.example.com", measurementId: "G-TEST" } },
      { name: "properties/321/dataStreams/2", type: "WEB_DATA_STREAM",
        webStreamData: { defaultUri: "https://user:password@invalid.example.com", measurementId: "G-INVALID" } },
      { name: "properties/321/dataStreams/3", type: "IOS_APP_DATA_STREAM", iosAppStreamData: {} },
    ] });
  }
  if (url.hostname === "analyticsadmin.googleapis.com" && url.pathname.endsWith("/properties/322/dataStreams")) {
    return Response.json({ error: { message: "Hidden account info" } }, { status: 403 });
  }
  if (url.hostname === "www.googleapis.com" && url.pathname.endsWith("/searchAnalytics/query")) {
    const account = new Headers(init.headers).get("authorization").slice(7);
    const args = JSON.parse(init.body);
    const fields = args.dimensions.join(",");
    if (account === "broken-report" && !fields) return new Response("<html>private diagnostic</html>");
    const ai = args.scope === "generativeAi";
    const page = args.dimensionFilterGroups?.[0]?.filters?.[0];
    if (fields === "date" && page?.operator === "equals") {
      const after = args.startDate > "2026-09-15";
      const clicks = after ? (page.expression.endsWith("/control") ? 12 : 20) : 10;
      return Response.json({ rows: Array.from({ length: 7 }, (_, i) => ({
        keys: [new Date(Date.parse(args.startDate) + i * 86400000).toISOString().slice(0, 10)],
        clicks, impressions: 100, ctr: clicks / 100, ...(ai ? {} : { position: 4 }),
      })) });
    }
    if (fields === "date") return Response.json({ rows: Array.from({ length: 7 }, (_, i) => ({
      keys: [new Date(Date.parse(args.startDate) + i * 86400000).toISOString().slice(0, 10)],
      clicks: (i + 1) * (ai ? 1 : 8), impressions: (i + 1) * (ai ? 12 : 120), ...(!ai && { position: 6 }),
    })) });
    const article = page?.operator === "includingRegex" ? page.expression.slice(1).replaceAll("\\.", ".") + "scheduling" : "https://new.example.com/scheduling";
    if (fields === "page") return Response.json({ rows: [{ keys: [article], clicks: ai ? 28 : 34, impressions: ai ? 336 : 500, ...(!ai && { position: 8 }) }] });
    if (fields === "query,page") return Response.json({ rows: [
      { keys: ["best studio calendar", article], clicks: 23, impressions: 1234, position: 6.5 },
      { keys: ["best studio calendar", article + "-guide"], clicks: 6, impressions: 400, position: 10 },
      { keys: ["booking software for small teams", article], clicks: 0, impressions: 810, position: 12.4 },
    ] });
    if (ai) return Response.json({ rows: [{ clicks: 28, impressions: 336, ctr: 28 / 336 }] });
    return Response.json({ rows: [{ keys: [account + " search query"], clicks: 12, impressions: 60 }] });
  }
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
  if (url.href === "https://www.googleapis.com/siteVerification/v1/token" && method === "POST" &&
      body.site?.identifier === "new.example.com" && body.verificationMethod === "DNS_TXT") {
    return Response.json({ token: "google-site-verification=fixture" });
  }
  if (url.href === "https://www.googleapis.com/siteVerification/v1/webResource?verificationMethod=DNS_TXT" &&
      method === "POST" && body.site?.type === "INET_DOMAIN" && body.site.identifier === "new.example.com") {
    return Response.json({ id: "verified" });
  }
  if (url.hostname === "www.googleapis.com" && method === "GET" &&
      decodeURIComponent(url.pathname) === "/webmasters/v3/sites/sc-domain:example.com/sitemaps") {
    return Response.json({sitemap:["maps.example.com","studio.example.com","sibling.example.com"].flatMap(h=>[
      {path:"https://"+h+"/sitemap.xml",isPending:false,isSitemapsIndex:false,lastDownloaded:"2026-11-10T15:00:00Z",
        errors:"0",warnings:"2",contents:[{type:"web",submitted:"312",indexed:"99"}],extra:"never-store"},
      {path:"https://"+h+"/private?never-store",errors:"47"},
    ])});
  }
  if (url.hostname === "www.googleapis.com" && method === "PUT" &&
      decodeURIComponent(url.pathname) === "/webmasters/v3/sites/sc-domain:new.example.com") {
    return new Response(null, { status: 204 });
  }
  if (url.hostname === "www.googleapis.com" && method === "PUT" &&
      decodeURIComponent(url.pathname).startsWith("/webmasters/v3/sites/sc-domain:example.com/sitemaps/https://")) {
    if (url.pathname.includes("unconfirmed")) return Response.json({ error: { message: "private diagnostic" } }, { status: 503 });
    return new Response(null, { status: 204 });
  }
  if (url.hostname === "api.cloudflare.com" && new Headers(init.headers).get("authorization") === "Bearer cloudflare-fixture") {
    const base = "/client/v4/zones";
    const zonePath = base + "/" + zone;
    if (url.pathname === base) {
      if (url.searchParams.get("name") === "example.com")
        return Response.json({ success:true, result:[{ id:zone, name:"example.com", status:"active" }] });
      const matches = [null, "new.example.com"].includes(url.searchParams.get("name"));
      return Response.json({ success: true, result: matches ? [{ id: zone, name: "new.example.com", status: "active" }] : [] });
    }
    if (url.pathname === "/client/v4/graphql" && method === "POST" && body.query.includes("WebmasterTraffic") &&
        body.query.includes('zoneTag: "' + zone + '"')) return httpResponse(body);
    if (url.pathname === zonePath + "/bot_management") {
      if (method === "PUT" && Object.keys(body).join(",") === "ai_training") policy = { ...policy, ...body };
      if (method === "GET" || method === "PUT") return Response.json({ success: true, result: policy });
    }
    if (url.pathname === zonePath + phase && method === "GET") {
      return Response.json({ success: true, result: { id: ruleset, rules: [unrelatedRule, crawlerRule].filter(Boolean) } });
    }
    if (url.pathname === zonePath + "/rulesets/" + ruleset + "/rules" && method === "POST" &&
        body.action === "block" && body.ref === "edge_webmaster_crawler_gptbot" && body.expression === 'http.user_agent contains "GPTBot"' && !crawlerRule) {
      crawlerRule = { ...body, id: ruleId };
      return Response.json({ success: true, result: { id: ruleset, rules: [unrelatedRule, crawlerRule] } });
    }
    if (url.pathname === zonePath + "/rulesets/" + ruleset + "/rules/" + ruleId && method === "DELETE" && crawlerRule) {
      crawlerRule = undefined;
      return Response.json({ success: true, result: { id: ruleset, rules: [unrelatedRule] } });
    }
    if (url.pathname === "/client/v4/graphql" && method === "POST" && body.query.includes('zoneTag: "' + zone + '"') &&
        body.query.includes('userAgent_like: "%GPTBot%"')) {
      return Response.json({ data: { viewer: { zones: [{ httpRequestsAdaptiveGroups: [
        { count: 15, dimensions: { userAgent: "GPTBot", edgeResponseStatus: 200, ...(body.query.includes("clientRequestPath") ? { clientRequestPath: "/pricing", clientRequestHTTPHost: "new.example.com" } : {}) }, sum: { edgeResponseBytes: 5000 } },
      ] }] } }, errors: null });
    }
  }
  if (url.hostname === "ssl.bing.com" && url.pathname.endsWith("/GetUserSites")) {
    return new Response(null, { status: 301, headers: { location: "https://www.bing.com" + url.pathname } });
  }
  if (["ssl.bing.com", "www.bing.com"].includes(url.hostname) && url.searchParams.get("apikey") === "bing-fixture") {
    const site = "https://new.example.com/";
    const code = "258CAD36B9EEE22F1CFDEB4C239D26BB";
    if (url.pathname.endsWith("/GetUserSites")) return Response.json({ d: [{ Url: site, AuthenticationCode: code }] });
    const linked = url.searchParams.get("siteUrl");
    if (url.pathname.endsWith("/GetFeeds") && ["https://maps.example.com/","https://studio.example.com/"].includes(linked))
      return Response.json({d:[{Url:linked+"sitemap.xml",Type:"Sitemap",Status:"Success",UrlCount:303,
        LastCrawled:"/Date(1750000000000-0700)/",hidden:"never-store"},{Url:"https://sibling.example.com/not-ours.xml"}]});
    if (method === "GET" && url.searchParams.get("siteUrl") === site) {
      if (url.pathname.endsWith("/GetPageStats")) return Response.json({ d: [{ Url: site + "article", Clicks: 120, Impressions: 700 }] });
      if (url.pathname.endsWith("/GetCrawlIssues")) return Response.json({ d: [{ Url: site + "old", HttpCode: 404 }] });
      if (url.pathname.endsWith("/GetQueryStats")) return Response.json({ d: [{ Query: "team scheduler", Clicks: 90 }] });
      if (url.pathname.endsWith("/GetUrlSubmissionQuota")) return Response.json({ d: { DailyQuota: 10, MonthlyQuota: 50 } });
      if (url.pathname.endsWith("/GetContentSubmissionQuota")) return Response.json({ d: { DailyQuota: 3 } });
      if (url.pathname.endsWith("/GetCrawlSettings")) return Response.json({ d: { CrawlRate: crawlRates, AjaxEnabled: true } });
      if (url.pathname.endsWith("/GetBlockedUrls")) return Response.json({ d: searchBlocks });
      if (url.pathname.endsWith("/GetUrlLinks") && url.searchParams.get("link") === JSON.stringify(site + "article?lang=en") &&
          url.searchParams.get("page") === "0") return Response.json({ d: { TotalPages: 1 } });
      if (url.pathname.endsWith("/GetFeeds")) return Response.json({ d: feeds });
      if (url.pathname.endsWith("/GetUrlInfo")) {
        if (url.searchParams.get("url") === site + "pricing") return Response.json({ d: {
          Url: site + "pricing", HttpStatus: 200, IsPage: true, LastCrawledDate: "/Date(1796112000000-0700)/",
        } });
        if (url.searchParams.get("url") === site + "article?lang=en") return Response.json({ d: { Url: site + "article?lang=en" } });
        return Response.json({ Message: "Expected unquoted URL" }, { status: 400 });
      }
    }
    if (method === "POST" && body.siteUrl === site) {
      if (url.pathname.endsWith("/SaveCrawlSettings") && body.crawlSettings?.AjaxEnabled === true) {
        crawlRates = body.crawlSettings.CrawlRate;
        return Response.json({ d: null });
      }
      if (url.pathname.endsWith("/SubmitContent") && body.url === site + "article?lang=en" &&
          body.dynamicServing === 0 && atob(body.httpMessage).startsWith("HTTP/1.1 200 OK\r\n") &&
          atob(body.httpMessage).includes("Content-Length: 10\r\n\r\n")) return Response.json({ d: null });
      if (url.pathname.endsWith("/FetchUrl") && body.url === site + "article?lang=en") return Response.json({ d: null });
      if (url.pathname.endsWith("/AddBlockedUrl") && body.blockedUrl?.EntityType === 0 && body.blockedUrl?.RequestType === 1) {
        searchBlocks = [body.blockedUrl];
        return Response.json({ d: null });
      }
      if (url.pathname.endsWith("/RemoveBlockedUrl") && searchBlocks[0]?.Url === body.blockedUrl?.Url) {
        searchBlocks = [];
        return Response.json({ d: null });
      }
      if (url.pathname.endsWith("/RemoveSite")) return Response.json({ d: null });
      if (url.pathname.endsWith("/SubmitUrlBatch") && body.urlList?.length === 1 && body.urlList[0] === site + "article?lang=en") return Response.json({ d: null });
      if (url.pathname.endsWith("/RemoveFeed") && feeds.includes(body.feedUrl)) {
        feeds = feeds.filter(feed => feed !== body.feedUrl);
        return Response.json({ d: null });
      }
      if (url.pathname.endsWith("/AddSite")) return Response.json({ d: null });
      if (url.pathname.endsWith("/VerifySite")) return Response.json({ d: true });
      if (url.pathname.endsWith("/SubmitFeed") && body.feedUrl === site + "sitemap.xml") {
        feeds = [body.feedUrl];
        return Response.json({ d: null });
      }
    }
  }
  if (url.hostname === "analyticsadmin.googleapis.com") {
    if (url.pathname === "/v1beta/properties" && method === "GET" && url.searchParams.get("filter") === "parent:accounts/12") {
      return Response.json({ properties: [{ name: "properties/42", displayName: "Existing site", timeZone: "America/Denver", currencyCode: "USD" }] });
    }
    if (url.pathname === "/v1beta/properties" && method === "POST" && body.parent === "accounts/12" &&
        body.displayName === "New site" && body.timeZone === "America/Denver" && body.currencyCode === "USD") {
      return Response.json({ name: "properties/43", ...body });
    }
    if (url.pathname === "/v1beta/properties/43/dataStreams") {
      if (method === "GET") return Response.json({ dataStreams: [] });
      if (body.type === "WEB_DATA_STREAM" && body.webStreamData?.defaultUri === "https://new.example.com") {
        return Response.json({ name: "properties/43/dataStreams/99", webStreamData: { measurementId: "G-FIXTURE" } });
      }
    }
  }
  const keyFile = /^\/([A-Za-z0-9-]{43})\.txt$/.exec(url.pathname);
  if (url.origin === "https://new.example.com" && keyFile) return new Response(keyFile[1]);
  if (url.hostname === "api.indexnow.org" && /^[A-Za-z0-9-]{43}$/.test(body.key) && body.host === "new.example.com") return new Response(null, { status: 202 });
  throw new Error("Unexpected outbound request in local probe");
};
