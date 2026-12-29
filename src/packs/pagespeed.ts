import { providerJson, request } from "../effects/http";
import * as Effect from "effect/Effect";
import { operation, fail, program, type Steps } from "../effects/program";
import { choice, integer } from "../sites/validate";
import { getCredential } from "../creds";
import { obj, type ConnectorPack } from "../registry";
import { isRecord, str } from "../util";

interface PsCred {
  api_key?: string;
}

const keyParam = operation(function* (env: Parameters<typeof getCredential>[0]): Steps<string> {
  const cred = yield* getCredential<PsCred>(env, "pagespeed");
  return cred?.api_key ? `&key=${encodeURIComponent(cred.api_key)}` : "";
});

const runOnce = operation(function* (env: Parameters<typeof getCredential>[0], url: string, strategy: string) {
  const params = new URLSearchParams({ url, strategy, category: "performance" });
  const data = yield* request(
    `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${params.toString()}${yield* keyParam(env)}`, { redirect: "manual" },
    res => res.ok ? providerJson(res, "PageSpeed", 16 * 1024 * 1024) : fail("PageSpeed " + res.status + " request failed."),
    60_000,
  );
  if (!isRecord(data)) return yield* fail("PageSpeed returned an invalid response.");
  const lh = isRecord(data.lighthouseResult) ? data.lighthouseResult : {};
  const categories = isRecord(lh.categories) ? lh.categories : {};
  const audits = isRecord(lh.audits) ? lh.audits : {};
  const pick = (id: string) => {
    const audit = audits[id];
    return isRecord(audit) ? (audit.displayValue ?? audit.numericValue ?? null) : null;
  };
  const perf = categories.performance;
  return {
    strategy,
    score: isRecord(perf) ? perf.score : null,
    lcp: pick("largest-contentful-paint"),
    cls: pick("cumulative-layout-shift"),
    inp: null,
    tbt: pick("total-blocking-time"),
    ttfb: pick("server-response-time"),
    final_url: data.id ?? url,
  };
});

const cruxFetch = operation(function* (env: Parameters<typeof getCredential>[0], method: string, body: Record<string, unknown>): Steps<{ status: number; ok: boolean; data: Record<string, unknown> }> {
  return yield* request(`https://chromeuxreport.googleapis.com/v1/records:${method}?${(yield* keyParam(env)).slice(1)}`, {
    method: "POST", redirect: "manual",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }, res => program(function* () {
    const data = yield* Effect.orElseSucceed(providerJson(res, "CrUX"), () => null);
    if (res.ok && !isRecord(data)) return yield* fail("CrUX returned an invalid response.");
    return { status: res.status, ok: res.ok, data: isRecord(data) ? data : {} };
  }));
});

function cruxError(data: Record<string, unknown>): { message: string; status: string } {
  const err = isRecord(data.error) ? data.error : {};
  const status = str(err.status);
  const message = /API key not valid/i.test(str(err.message)) ? "API key not valid. Check the saved key." :
    status === "PERMISSION_DENIED" ? "Check API key permissions." : "";
  return { message, status };
}

const crux = operation(function* (env: Parameters<typeof getCredential>[0], method: string, args: Record<string, unknown>) {
  const body: Record<string, unknown> = { url: str(args.url) || undefined, origin: str(args.origin) || undefined };
  if (!body.url && !body.origin) return yield* fail("url or origin is required.");
  if (body.url && body.origin) return yield* fail("Choose a page or an origin, one at a time.");
  if (args.form_factor !== undefined) body.formFactor = choice(args.form_factor, ["PHONE", "DESKTOP", "TABLET"] as const);
  if (method === "queryHistoryRecord") {
    body.collectionPeriodCount = integer(args.periods ?? 12, 1, 40, "Collection periods");
    body.metrics = ["largest_contentful_paint", "cumulative_layout_shift", "interaction_to_next_paint"];
  }
  const { status, ok, data } = yield* cruxFetch(env, method, body);
  if (status === 404) return yield* fail("CrUX has no eligible data for this target and device.");
  if (!ok) {
    return yield* fail(`CrUX ${status}: ${cruxError(data).message || "request failed (a key may be required)"}`);
  }
  return data.record ?? data;
});

// Probe origin for the health check: google.com's own origin has near-certain
// CrUX coverage (it is among the highest-traffic origins on the web), so a
// missing record there would mean an API problem, not a data gap.
const CRUX_PROBE_ORIGIN = "https://www.google.com";

const pagespeedHealth = operation(function* (env: Parameters<typeof getCredential>[0]) {
  const cred = yield* getCredential<PsCred>(env, "pagespeed");
  if (!cred?.api_key) {
    yield* runOnce(env, CRUX_PROBE_ORIGIN, "mobile");
    return { ok: true, detail: "PageSpeed responded with no API key saved. Add a key for CrUX.", count: null };
  }
  const { status, ok, data } = yield* cruxFetch(env, "queryRecord", { origin: CRUX_PROBE_ORIGIN });
  // CrUX answers a query for an origin with no field data as 404 NOT_FOUND.
  // Reaching that answer still proves the request was authenticated and the
  // API is enabled, so it counts as the key being accepted.
  const notFound = status === 404 || cruxError(data).status === "NOT_FOUND";
  if (ok || notFound) {
    return {
      ok: true,
      detail: "Optional API key verified against CrUX",
      count: null,
    };
  }
  const message = cruxError(data).message || "request failed";
  return {
    ok: false,
    detail: `Optional API key not verified: CrUX ${status}: ${message}`,
    count: null,
  };
});

const cruxInput = { url: { type: "string" }, origin: { type: "string" },
  form_factor: { type: "string", enum: ["PHONE", "DESKTOP", "TABLET"] } };

export const pagespeedPack: ConnectorPack = {
  id: "pagespeed-crux",
  name: "PageSpeed Insights + CrUX",
  namespace: "pagespeed",
  authType: "optional-key",
  blurb: "Run a lab performance test for any public URL. Add a Google API key for real-user metrics and history.",
  provider: "Google",
  connectionId: "pagespeed",
  setupKind: "no-setup-optional-key",
  authLabel: "No setup — optional API key",
  access: "Read-only",
  examples: [
    "Run a PageSpeed score with LCP, CLS and INP for any URL",
    "See real-user CrUX field data for a URL or origin",
    "Compare CrUX history over 12 collection periods",
  ],
  recommendation: "PageSpeed is available immediately. CrUX requires an API key.",
  availableWithoutSetup: true,
  setupFields: [
    { key: "api_key", label: "Google API key (optional)", type: "password", help: "Any Google Cloud API key with PageSpeed Insights + Chrome UX Report APIs enabled." },
  ],
  credentialsPresent: operation(function* (env) {
    return Boolean((yield* getCredential<PsCred>(env, "pagespeed"))?.api_key);
  }),
  health: pagespeedHealth,
  tools: [
    {
      name: "pagespeed_run",
      namespace: "pagespeed",
      description: "Run PageSpeed Insights for a URL. strategy: mobile, desktop or both (default both). Lab score, LCP, CLS, total blocking time and server response. Use CrUX for field INP.",
      inputSchema: obj(
        {
          url: { type: "string" },
          strategy: { type: "string", enum: ["mobile", "desktop", "both"] },
        },
        ["url"],
      ),
      write: false,
      handler: operation(function* (ctx, args) {
        const strategy = str(args.strategy) || "both";
        const url = str(args.url);
        if (!url) return yield* fail("url is required.");
        if (strategy === "both") {
          const [mobile, desktop] = yield* Effect.all([
            runOnce(ctx.env, url, "mobile"),
            runOnce(ctx.env, url, "desktop"),
          ], { concurrency: 4 });
          return { url, mobile, desktop };
        }
        return { url, result: yield* runOnce(ctx.env, url, strategy) };
      }),
    },
    {
      name: "pagespeed_crux_record",
      requiresCredential: true,
      namespace: "pagespeed",
      description: "Current Chrome UX Report field data for a url or origin.",
      inputSchema: obj(cruxInput),
      write: false,
      handler: (ctx, args) => crux(ctx.env, "queryRecord", args),
    },
    {
      name: "pagespeed_crux_history",
      requiresCredential: true,
      namespace: "pagespeed",
      description: "CrUX history for LCP, CLS and INP for a url or origin. Defaults to 12 weekly collection periods.",
      inputSchema: obj({ ...cruxInput, periods: { type: "integer", minimum: 1, maximum: 40 } }),
      write: false,
      handler: (ctx, args) => crux(ctx.env, "queryHistoryRecord", args),
    },
  ],
};
