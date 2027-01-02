import * as Effect from "effect/Effect";
import { HttpStatusError, readText, request } from "../effects/http";
import { operation, database, fail } from "../effects/program";
import { getCredential, putCredential } from "../creds";
import { obj, type ConnectorPack, type Env } from "../registry";
import { OpError, randomToken, str } from "../util";

const prefix = "indexnow:";
const dbPrefix = "cred:" + prefix;

function webUrl(value: unknown) {
  const url = URL.parse(str(value));
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password || url.hash)
    throw new OpError("Enter an absolute HTTPS URL without a port, credentials or fragment.");
  if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(url.hostname) || /\.(?:local|localhost|internal)$/.test(url.hostname))
    throw new OpError("Use a public website hostname.");
  return url;
}

function siteRoot(value: unknown) {
  const url = webUrl(value);
  if (url.href !== url.origin + "/") throw new OpError("Enter the site homepage, without a path or query.");
  return url.href;
}

const sites = operation(function* (env: Env) {
  const rows = yield* database(() => env.DB.prepare("SELECT key FROM settings WHERE key GLOB ?1 ORDER BY key").bind(dbPrefix + "*").all<{ key: string }>());
  return rows.results.map(row => row.key.slice(dbPrefix.length));
});

export const verifyFile = operation(function* (site: string, key: string) {
  const failure = "Host the downloaded key file at the HTTPS site root, readable without a login or redirect, then retry.";
  const text = yield* Effect.orElseSucceed(request(site + key + ".txt", {}, res =>
    res.status === 200 ? readText(res, 256) : fail(failure), 8_000), () => "");
  if (text.trim() !== key) return yield* fail(failure);
});

export function indexKey(value: unknown) {
  const key = str(value);
  if (!/^[a-zA-Z0-9-]{8,128}$/.test(key)) throw new OpError("Use an IndexNow key of 8–128 letters, digits or dashes.");
  return key;
}

export const indexWarning = "Check the deployment for an existing IndexNow key first. A differently named key file cannot be discovered from the site root. Reuse a known key via api_key before preparing a new one.";

export function keyFile(site: string, value?: unknown) {
  const key = indexKey(value ?? randomToken("").replaceAll("_", "-"));
  return { site_url: site, key, file_name: key + ".txt", file_contents: key,
    ...(value == null ? { warning: indexWarning } : {}) };
}

export const configureIndexNow = operation(function* (env: Env, args: Record<string, unknown>) {
  const site = siteRoot(args.site_url);
  const key = indexKey(args.api_key);
  yield* verifyFile(site, key);
  yield* putCredential(env, prefix + site, key);
  return { ok: true, site };
});

const savedKey = operation(function* (env: Env, site: string) {
  const key = yield* getCredential<string>(env, prefix + site);
  if (!key) return yield* fail("Verify the key file for this site in Connections first.");
  return key;
});

export const submitIndexNow = operation(function* (env: Env, args: Record<string, unknown>) {
  const site = siteRoot(args.site_url);
  if (!Array.isArray(args.urls) || !args.urls.length || args.urls.length > 10000)
    return yield* fail("Enter between 1 and 10,000 changed URLs for this site.");
  const urls = args.urls.map(value => {
    const url = webUrl(value);
    if (url.origin + "/" !== site) throw new OpError("Every submitted URL must belong to the selected site.");
    return url.href;
  });
  const urlList = [...new Set(urls)];
  const key = yield* savedKey(env, site);
  const status = yield* request("https://api.indexnow.org/indexnow", {
    method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, redirect: "manual",
    body: JSON.stringify({ host: new URL(site).hostname, key, urlList }),
  }, response => Effect.succeed(response.status));
  if (status !== 200 && status !== 202) return yield* Effect.fail(new HttpStatusError(`IndexNow returned HTTP ${status}. ${status === 429 ? "Wait before retrying." : "Check the site, URLs and public key file."}`, status));
  return { status, submitted: urlList.length, message: status === 202 ? "Received; IndexNow key validation is pending." : "Submitted to IndexNow." };
});

const siteField = { type: "string", description: "Verified HTTPS site root, including trailing slash." };
export const indexNowPack: ConnectorPack = {
  id: "indexnow", namespace: "indexnow", name: "IndexNow", provider: "IndexNow", connectionId: "indexnow",
  authType: "api-key", setupKind: "api-key", authLabel: "Site verification file", access: "Read + write actions",
  blurb: "Notify participating search engines when pages are added, updated or removed.",
  examples: ["Check a site's verification file", "Submit changed URLs for a verified site"],
  recommendation: "Connect a site where you can publish a text file at the root.", setupFields: [],
  credentialsPresent: operation(function* (env) {
    return (yield* sites(env)).length > 0;
  }),
  health: operation(function* (env) {
    const items = yield* sites(env);
    return { ok: items.length > 0, items, count: items.length, detail: `Sites verified at setup: ${items.length}` };
  }),
  tools: [
    {
      name: "indexnow_prepare_site", namespace: "indexnow", setup: true, write: true,
      description: indexWarning + " Prepare an IndexNow verification file. Publish it at the site's HTTPS root, then call indexnow.verify_site with the same key.",
      inputSchema: obj({ site_url: siteField, api_key: { type: "string", description: "Optional existing key to publish." } }, ["site_url"]),
      handler: operation(function* ({ env }, args) {
        const site = siteRoot(args.site_url);
        if (yield* getCredential(env, prefix + site)) return { site_url: site, already_configured: true };
        return keyFile(site, args.api_key);
      }),
    },
    {
      name: "indexnow_verify_site", namespace: "indexnow", setup: true, write: true,
      description: "Verify a published IndexNow key file and enable URL submissions for the site.",
      inputSchema: obj({ site_url: siteField, api_key: { type: "string", description: "Key already published in the root key file." } }, ["site_url", "api_key"]),
      handler: ({ env }, args) => configureIndexNow(env, args),
    },
    { name: "indexnow_check_site", namespace: "indexnow", description: "Check that the saved site's public key file still matches.",
      inputSchema: obj({ site_url: siteField }, ["site_url"]), write: false,
      handler: operation(function* ({env}, args) {
        const site = siteRoot(args.site_url);
        yield* verifyFile(site, yield* savedKey(env, site));
        return { site, verified: true };
      }) },
    { name: "indexnow_submit_urls", namespace: "indexnow", description: "Notify IndexNow about added, changed or deleted URLs on one verified site.",
      inputSchema: obj({ site_url: siteField, urls: { type: "array", items: { type: "string" } } }, ["site_url", "urls"]),
      write: true, handler: ({env}, args) => submitIndexNow(env, args) },
  ],
};

export const disconnectIndexNow = operation(function* (env: Env) {
  yield* database(() => env.DB.prepare("DELETE FROM settings WHERE key GLOB ?1").bind(dbPrefix + "*").run());
});
