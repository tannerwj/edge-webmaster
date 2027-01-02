import { homepageProof } from "./bing-proof";
import { deadline, HttpStatusError, request, readText } from "../effects/http";
import * as Effect from "effect/Effect";
import { operation, fail, program, validate } from "../effects/program";
import { getCredential } from "../creds";
import { obj, SITE_URL, type ConnectorPack } from "../registry";
import { bytesToB64, isRecord, OpError, str } from "../util";

const API = "https://ssl.bing.com/webmaster/api.svc/json";

interface BingCred {
  api_key: string;
}

const bingFetch = operation(function* (url: URL, options: RequestInit) {
  for (let hop = 0; hop < 4; hop++) {
    const res = yield* request(url.href, options, response => program(function* () {
      const { status, headers, ok } = response;
      const text = ok ? yield* Effect.mapError(readText(response, 8 * 1024 * 1024),
        () => new OpError("Bing returned an invalid or oversized response.")) : "";
      return { status, headers, ok, text };
    }));
    if (![301, 302, 303, 307, 308].includes(res.status)) return res;
    const next = URL.parse(res.headers.get("location") ?? "", url);
    if (!next || next.protocol !== "https:" || next.port || next.username || next.password ||
        !["ssl.bing.com", "www.bing.com", "bing.com"].includes(next.hostname) ||
        next.pathname.toLowerCase() !== url.pathname.toLowerCase()) {
      return yield* fail("Bing redirected the request outside its documented API.");
    }
    next.search = url.search;
    url = next;
  }
  return yield* fail("Bing redirected too many times.");
});

const bingCall = operation(function* (env: Parameters<typeof getCredential>[0], method: string, site?: string, body?: Record<string, unknown>, query?: URLSearchParams) {
  const cred = yield* getCredential<BingCred>(env, "bing");
  if (!cred?.api_key) return yield* fail("Bing Webmaster is not connected. Add its API key in setup.");
  const params = new URLSearchParams({ apikey: cred.api_key });
  if (site) params.set("siteUrl", site);
  query?.forEach((value, key) => params.set(key, value));
  const send = () => Effect.mapError(deadline(bingFetch(new URL(`${API}/${method}?${params.toString()}`), {
    ...(body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  }), 20_000), error => error instanceof OpError ? error : new OpError("Could not reach Bing for " + method + ". Try again."));
  let res = yield* send();
  if (res.status === 400 && query && !body) {
    const quoted = [...query].filter(([, value]) => value.startsWith('"'));
    for (const [key, value] of quoted) params.set(key, JSON.parse(value) as string);
    if (quoted.length) res = yield* send();
  }
  if (!res.ok) {
    const help = res.status === 401 ? "Reconnect the Bing Webmaster API key in Connections." :
      res.status === 403 ? "The connected Bing account needs access to this site." :
      res.status === 429 ? "Wait for Bing's quota to reset." : "Check the site URL and operation.";
    return yield* Effect.fail(new HttpStatusError(`Bing ${method} failed (HTTP ${res.status}). ${help}`, res.status));
  }
  const text = res.text;
  if (!text.trim() && body) return null;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return yield* fail(`Bing ${method} did not return a JSON response.`);
  }
  if (!isRecord(data)) return yield* fail(`Bing ${method} did not return a JSON response.`);
  return Object.hasOwn(data, "d") ? data.d : data;
});

const siteTool = (
  name: string,
  method: string,
  description: string,
): ConnectorPack["tools"][number] => ({
  name,
  namespace: "bing",
  description,
  inputSchema: obj({ site_url: SITE_URL }, ["site_url"]),
  write: false,
  handler: (ctx, args) => bingCall(ctx.env, method, str(args.site_url)),
});

function bingUrl(value: unknown, allowQuery = false) {
  const url = URL.parse(str(value));
  if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password || url.hash || (!allowQuery && url.search)) {
    throw new OpError("Enter an absolute HTTP or HTTPS URL without credentials or fragments. Queries are only allowed for individual pages.");
  }
  return url.href;
}

const bingSites = operation(function* (env: Parameters<typeof bingCall>[0]) {
  const list = yield* bingCall(env, "GetUserSites");
  if (!Array.isArray(list)) return yield* fail("Bing did not confirm the site list. Check the Webmaster API key.");
  return list.filter(isRecord);
});

const addBingSite = operation(function* (env: Parameters<typeof bingCall>[0], siteUrl: string) {
  const match = (item: Record<string, unknown>) => URL.parse(str(item.Url))?.href === siteUrl;
  let site = (yield* bingSites(env)).find(match);
  if (!site) {
    yield* bingCall(env, "AddSite", undefined, { siteUrl });
    site = (yield* bingSites(env)).find(match);
  }
  const code = str(site?.AuthenticationCode);
  const proof = /^[a-f0-9]{32}$/i.test(code) ? `<meta name="msvalidate.01" content="${code}">` : null;
  return { site_url: siteUrl, verified: site?.IsVerified === true, meta_tag: proof };
});

function bingWrite(name: string, method: string, description: string): ConnectorPack["tools"][number] {
  const sitemap = method === "SubmitFeed";
  return {
    name, namespace: "bing", description, write: true,
    inputSchema: sitemap ? obj({ site_url: SITE_URL, sitemap_url: SITE_URL }, ["site_url", "sitemap_url"]) : obj({ site_url: SITE_URL }, ["site_url"]),
    handler: operation(function* (ctx, args) {
      const { env } = ctx;
      const siteUrl = bingUrl(args.site_url);
      if (method === "AddSite") return yield* addBingSite(env, siteUrl);
      const body: Record<string, string> = sitemap ? { siteUrl, feedUrl: bingUrl(args.sitemap_url) } : { siteUrl };
      const result = yield* bingCall(env, method, undefined, body);
      if (method === "VerifySite") {
        if (result === true) return { site_url: siteUrl, verified: true, state: "verified" };
        const pending = { site_url: siteUrl, verified: false, state: "pending_proof" };
        if (ctx.mode !== "site" || ctx.grants?.sites?.[0] !== siteUrl) return pending;
        const sites = yield* Effect.orElseSucceed(bingSites(env), () => []);
        const code = str(sites.find(s => URL.parse(str(s.Url))?.href === siteUrl)?.AuthenticationCode);
        return { ...pending, diagnostic: yield* homepageProof(siteUrl, /^[a-f0-9]{32}$/i.test(code) ? code : "") };
      }
      return { site_url: siteUrl, submitted: body.feedUrl };
    }),
  };
}

function propertyPage(site: string, value: unknown) {
  const base = new URL(site);
  const url = new URL(bingUrl(value, true));
  const prefix = base.pathname.endsWith("/") ? base.pathname : base.pathname + "/";
  if (url.origin !== base.origin || (url.pathname !== base.pathname && !url.pathname.startsWith(prefix))) {
    throw new OpError("Use a page URL within the Bing property.");
  }
  return url.href;
}

const pageSchema = { type: "string", description: "Absolute URL within the Bing property. Query strings are accepted." };

function bingRead(name: string, method: string, description: string, field: string, param: string, isPage = true): ConnectorPack["tools"][number] {
  return {
    ...siteTool(`bing_${name}`, method, description),
    inputSchema: obj({ site_url: SITE_URL, [field]: isPage ? pageSchema : { type: "string" } }, ["site_url", field]),
    handler: operation(function* ({ env }, args) {
      const site = bingUrl(args.site_url);
      const value = isPage ? propertyPage(site, args[field]) : str(args[field]).trim();
      if (!value) throw new OpError(`Provide ${field}.`);
      return yield* bingCall(env, method, site, undefined, new URLSearchParams({ [param]: JSON.stringify(value) }));
    }),
  };
}

// Preflight before reserving a review. A rejected quota check leaves the action pending.
export const planBingUrls = operation(function* (env: Parameters<typeof bingCall>[0], args: Record<string, unknown>) {
  const siteUrl = bingUrl(args.site_url);
  if (!Array.isArray(args.urls) || !args.urls.length || args.urls.length > 500)
    return yield* fail("Submit between 1 and 500 URLs per request.");
  const urlList = [...new Set(args.urls.map(url => propertyPage(siteUrl, url)))];
  const data = yield* bingCall(env, "GetUrlSubmissionQuota", siteUrl);
  if (!isRecord(data) || typeof data.DailyQuota !== "number" || typeof data.MonthlyQuota !== "number")
    return yield* fail("Bing did not confirm the remaining submission quota. Check the connection.");
  const daily = data.DailyQuota;
  const monthly = data.MonthlyQuota;
  if (Math.min(daily, monthly) < urlList.length)
    return yield* fail("The request exceeds Bing's remaining submission quota. No URLs were sent.");
  return operation(function* () {
    yield* bingCall(env, "SubmitUrlBatch", undefined, { siteUrl, urlList });
    return { site_url: siteUrl, submitted: urlList.length, quota_consumed: urlList.length, quota_before: { daily, monthly } };
  });
});

const submitUrls: ConnectorPack["tools"][number] = {
  name: "bing_submit_urls", namespace: "bing", write: true,
  description: "Check quota and submit up to 500 changed URLs from one verified Bing site. Returns the quota before submission and the count of accepted unique URLs.",
  inputSchema: obj({ site_url: SITE_URL, urls: { type: "array", items: pageSchema, minItems: 1, maxItems: 500 } }, ["site_url", "urls"]),
  handler: operation(function* ({ env }, args) {
    const send = yield* planBingUrls(env, args);
    return yield* send();
  }),
};

const removeSitemap: ConnectorPack["tools"][number] = {
  name: "bing_remove_sitemap", namespace: "bing", write: true, destructive: true,
  description: "Remove a sitemap from the selected Bing property. Use list_sitemaps first to confirm the exact URL.",
  inputSchema: obj({ site_url: SITE_URL, sitemap_url: SITE_URL }, ["site_url", "sitemap_url"]),
  handler: operation(function* ({ env }, args) {
    const siteUrl = bingUrl(args.site_url);
    const feedUrl = bingUrl(args.sitemap_url);
    yield* bingCall(env, "RemoveFeed", undefined, { siteUrl, feedUrl });
    return { site_url: siteUrl, removed: feedUrl };
  }),
};

const fetchPage: ConnectorPack["tools"][number] = {
  name: "bing_request_fetch", namespace: "bing", write: true,
  description: "Ask Bing to fetch a URL within the site. Use get_fetch_details to check the provider's result.",
  inputSchema: obj({ site_url: SITE_URL, url: pageSchema }, ["site_url", "url"]),
  handler: operation(function* ({ env }, args) {
    const siteUrl = bingUrl(args.site_url);
    const url = propertyPage(siteUrl, args.url);
    yield* bingCall(env, "FetchUrl", undefined, { siteUrl, url });
    return { requested: url };
  }),
};

const removeSite: ConnectorPack["tools"][number] = {
  name: "bing_remove_site", namespace: "bing", write: true, destructive: true,
  description: "Remove the selected site from this Bing account. Only run with the user's explicit instruction and repeat the site's exact property URL to confirm.",
  inputSchema: obj({ site_url: SITE_URL, confirm_site_url: SITE_URL }, ["site_url", "confirm_site_url"]),
  handler: operation(function* ({ env }, args) {
    const siteUrl = bingUrl(args.site_url);
    if (args.confirm_site_url !== args.site_url) return yield* fail("Repeat the exact site_url as confirm_site_url to remove the Bing site.");
    yield* bingCall(env, "RemoveSite", undefined, { siteUrl });
    return { removed: siteUrl };
  }),
};

const updateCrawlSchedule: ConnectorPack["tools"][number] = {
  name: "bing_update_crawl_schedule", namespace: "bing", write: true,
  description: "Set Bingbot's 24 hourly crawl rates in Bing API order. Read and save the current settings before changing them.",
  inputSchema: obj({
    site_url: SITE_URL,
    crawl_rates: { type: "array", items: { type: "integer", minimum: 0, maximum: 10 }, minItems: 24, maxItems: 24 },
  }, ["site_url", "crawl_rates"]),
  handler: operation(function* ({ env }, args) {
    const siteUrl = bingUrl(args.site_url);
    const rates = args.crawl_rates;
    if (!Array.isArray(rates) || rates.length !== 24 || rates.some(rate => !Number.isInteger(rate) || rate < 0 || rate > 10)) {
      return yield* fail("Supply exactly 24 integer crawl rates from 0 to 10.");
    }
    const current = yield* bingCall(env, "GetCrawlSettings", siteUrl);
    if (!isRecord(current) || !Array.isArray(current.CrawlRate)) return yield* fail("Bing did not return the current crawl settings.");
    if (current.CrawlRate.every((value, index) => value === rates[index]) && current.CrawlRate.length === rates.length) return current;
    yield* bingCall(env, "SaveCrawlSettings", undefined, {
      siteUrl, crawlSettings: {
        __type: "CrawlSettings:#Microsoft.Bing.Webmaster.Api", CrawlRate: rates,
        ...(typeof current.AjaxEnabled === "boolean" && { AjaxEnabled: current.AjaxEnabled }),
        ...(typeof current.CrawlBoostEnabled === "boolean" && { CrawlBoostEnabled: current.CrawlBoostEnabled }),
      },
    });
    return yield* bingCall(env, "GetCrawlSettings", siteUrl);
  }),
};

function urlBlock(writeBlock: boolean): ConnectorPack["tools"][number] {
  return {
    name: writeBlock ? "bing_block_search_url" : "bing_unblock_search_url", namespace: "bing", write: true,
    destructive: writeBlock,
    description: writeBlock
      ? "Temporarily remove a page or directory from Bing search or clear only its cached copy. Confirm the target with the user first."
      : "Remove a temporary Bing search block. Get the exact URL, target and block type with list_search_blocks first.",
    inputSchema: obj({
      site_url: SITE_URL, url: pageSchema,
      target: { type: "string", enum: ["page", "directory"] },
      removal: { type: "string", enum: ["cache", "full"] },
    }, ["site_url", "url", "target", "removal"]),
    handler: operation(function* ({ env }, args) {
      const siteUrl = bingUrl(args.site_url);
      const url = propertyPage(siteUrl, args.url);
      if (args.target !== "page" && args.target !== "directory") return yield* fail("Choose page or directory.");
      if (args.target === "directory" && (new URL(url).search || !url.endsWith("/"))) return yield* fail("Use a directory URL ending in a slash.");
      if (args.removal !== "cache" && args.removal !== "full") return yield* fail("Choose cache or full removal.");
      yield* bingCall(env, writeBlock ? "AddBlockedUrl" : "RemoveBlockedUrl", undefined, {
        siteUrl, blockedUrl: {
          __type: "BlockedUrl:#Microsoft.Bing.Webmaster.Api",
          EntityType: args.target === "page" ? 0 : 1, RequestType: args.removal === "cache" ? 0 : 1, Url: url,
        },
      });
      return { url, block_requested: writeBlock };
    }),
  };
}

const submitContent: ConnectorPack["tools"][number] = {
  name: "bing_submit_content", namespace: "bing", write: true,
  description: "Send published HTML directly to Bing for an existing URL. Check the content submission quota first.",
  inputSchema: obj({
    site_url: SITE_URL, url: pageSchema, html: { type: "string", minLength: 1 },
  }, ["site_url", "url", "html"]),
  handler: operation(function* ({ env }, args) {
    const siteUrl = bingUrl(args.site_url);
    const url = propertyPage(siteUrl, args.url);
    const html = str(args.html);
    const encoder = new TextEncoder();
    const length = encoder.encode(html).length;
    if (!length || length > 1_000_000) return yield* fail("Supply published HTML up to 1 MB.");
    const message = encoder.encode(`HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: ${length}\r\n\r\n${html}`);
    yield* bingCall(env, "SubmitContent", undefined, { siteUrl, url, httpMessage: bytesToB64(message), structuredData: "", dynamicServing: 0 });
    return { submitted: url };
  }),
};

function bingBacklinks(pageSpecific: boolean): ConnectorPack["tools"][number] {
  return {
    ...siteTool(pageSpecific ? "bing_get_url_backlinks" : "bing_list_backlink_counts", pageSpecific ? "GetUrlLinks" : "GetLinkCounts",
      pageSpecific ? "Read inbound links to a page in the selected Bing property." : "List pages and their inbound link counts in the selected Bing property."),
    inputSchema: obj({
      site_url: SITE_URL, page: { type: "integer", minimum: 0, maximum: 32767 },
      ...(pageSpecific && { url: pageSchema }),
    }, pageSpecific ? ["site_url", "url"] : ["site_url"]),
    handler: operation(function* ({ env }, args) {
      const site = bingUrl(args.site_url);
      const page = args.page ?? 0;
      if (typeof page !== "number" || !Number.isInteger(page) || page < 0 || page > 32767) throw new OpError("Choose a page number from 0 to 32767.");
      const params = new URLSearchParams({ page: String(page) });
      if (pageSpecific) params.set("link", JSON.stringify(propertyPage(site, args.url)));
      return yield* bingCall(env, pageSpecific ? "GetUrlLinks" : "GetLinkCounts", site, undefined, params);
    }),
  };
}

export const bingPack: ConnectorPack = {
  id: "bing-webmaster",
  name: "Bing Webmaster Tools",
  namespace: "bing",
  authType: "api-key",
  blurb: "Manage Bing site verification, search reports, sitemaps and URL submissions with one API key.",
  provider: "Bing",
  connectionId: "bing",
  setupKind: "api-key",
  authLabel: "API key",
  access: "Read + write actions",
  examples: [
    "See top Bing queries and pages for a site",
    "Check crawl issues Bingbot found on a site",
    "Track Bing rank and traffic over time",
  ],
  recommendation: "Same idea as Search Console, for Bing",
  setupFields: [
    {
      key: "api_key",
      label: "Bing Webmaster API key",
      type: "password",
      help: "Bing Webmaster Tools → Settings → API Access → Generate API Key.",
    },
  ],
  credentialsPresent: operation(function* (env) {
    return Boolean((yield* getCredential<BingCred>(env, "bing"))?.api_key);
  }),
  health: operation(function* (env) {
    const sites = yield* bingCall(env, "GetUserSites");
    const count = Array.isArray(sites) ? sites.length : 0;
    const items = (Array.isArray(sites) ? sites : [])
      .map((s) => (isRecord(s) ? str(s.Url) : ""))
      .filter(Boolean)
      .slice(0, 100);
    return { ok: true, detail: `${count} verified sites`, count, items };
  }),
  tools: [
    {
      name: "bing_list_sites",
      namespace: "bing",
      description: "List every site verified in Bing Webmaster Tools for this API key.",
      inputSchema: obj(),
      write: false,
      handler: (ctx) => Effect.map(bingSites(ctx.env), sites => sites.map(({ Url, IsVerified }) => ({ Url, IsVerified }))),
    },
    bingWrite("bing_add_site", "AddSite", "Register a site and return its verification data. Publish the proof before calling bing.verify_site."),
    bingWrite("bing_verify_site", "VerifySite", "Ask Bing to check the published verification proof."),
    bingWrite("bing_submit_sitemap", "SubmitFeed", "Submit a sitemap to Bing for a verified site."),
    removeSitemap,
    submitUrls,
    fetchPage,
    removeSite,
    updateCrawlSchedule,
    urlBlock(true),
    urlBlock(false),
    submitContent,
    siteTool("bing_get_content_submission_quota", "GetContentSubmissionQuota", "Read the remaining direct HTML submission quota for a Bing site."),
    siteTool("bing_list_search_blocks", "GetBlockedUrls", "List temporary search result and cache blocks for the Bing property."),
    siteTool("bing_get_url_submission_quota", "GetUrlSubmissionQuota", "Read the remaining daily and monthly URL submission quota for a Bing site."),
    siteTool("bing_list_sitemaps", "GetFeeds", "List submitted sitemaps and Bing processing status for this site."),
    bingRead("get_sitemap_details", "GetFeedDetails", "Read the processing details for a submitted Bing sitemap.", "sitemap_url", "feedUrl", false),
    bingRead("get_url_info", "GetUrlInfo", "Inspect Bing's index information for a page.", "url", "url"),
    bingRead("get_url_traffic", "GetUrlTrafficInfo", "Read Bing search traffic for one page.", "url", "url"),
    bingRead("get_page_queries", "GetPageQueryStats", "Read Bing search queries for a page.", "url", "page"),
    bingRead("get_query_pages", "GetQueryPageStats", "Read Bing search page statistics for a query.", "query", "query", false),
    bingRead("get_query_traffic", "GetQueryTrafficStats", "Read Bing search traffic for a query.", "query", "query", false),
    bingRead("get_fetch_details", "GetFetchedUrlDetails", "Read the result of a Bing fetch request for a page.", "url", "url"),
    siteTool("bing_list_fetches", "GetFetchedUrls", "List fetch requests for a site."),
    siteTool("bing_get_crawl_settings", "GetCrawlSettings", "Read Bing's crawl schedule and crawl boost settings for a site."),
    bingBacklinks(false),
    bingBacklinks(true),
    siteTool("bing_get_crawl_stats", "GetCrawlStats", "Read Bing's crawl statistics for a site."),
    siteTool("bing_get_query_stats", "GetQueryStats", "Top search queries on Bing with clicks, impressions and positions for one site."),
    siteTool("bing_get_page_stats", "GetPageStats", "Top pages on Bing with clicks and impressions for one site."),
    siteTool("bing_get_traffic_stats", "GetRankAndTrafficStats", "Rank and traffic stats over time for one site on Bing."),
    siteTool("bing_get_crawl_issues", "GetCrawlIssues", "Crawl issues Bingbot found on one site: errors, redirects and blocked URLs."),
    {
      ...siteTool("bing_find_ai_performance", "GetUserSites", "Find the Bing AI Performance report for citation activity, cited pages and grounding queries."),
      handler: (_, args) => validate(() => ({
        site_url: bingUrl(args.site_url),
        dashboard: "https://www.bing.com/webmasters/",
        instructions: "Choose the site and open AI Performance. Bing provides this report through its dashboard.",
      })),
    },
  ],
};
