import * as Effect from "effect/Effect";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({ WorkerEntrypoint: class {} }));

import { putCredential } from "../src/creds";
import { UI_ASSET_FILES, UI_HTML } from "../src/frontend.gen";
import worker from "../src/index";
import type { Env } from "../src/registry";
import { nowSec } from "../src/util";

const staticRoot = new URL("../web/static/",import.meta.url);
const UI_ASSETS = Object.fromEntries(Object.entries(UI_ASSET_FILES).map(([path,file])=>[
  path,readFileSync(new URL(file.slice(1),staticRoot),"utf8"),
]));
const files = {
  async fetch(value: string, init: RequestInit) {
    const url=new URL(value);
    expect(url.search).toBe("");
    expect([...new Headers(init.headers)]).toHaveLength(0);
    return new Response(init.method==="HEAD" ? null : readFileSync(new URL(url.pathname.slice(1),staticRoot),"utf8"));
  }
} as unknown as Fetcher;

class FakeD1 {
  settings = new Map<string, { value: string; updatedAt: number }>();
  prefs = new Map<string, string>();
  prepare(sql: string) {
    let args: unknown[] = [];
    const stmt = {
      bind: (...a: unknown[]) => {
        args = a;
        return stmt;
      },
      first: async () => {
        if (sql.includes("FROM settings")) {
          const key = sql.includes("oauth_state") ? "oauth_state" : String(args[0]);
          const row = this.settings.get(key);
          return row === undefined ? null : { value: row.value, updated_at: row.updatedAt };
        }
        if (sql.includes("FROM user_preferences")) {
          const theme = this.prefs.get(String(args[0]));
          return theme === undefined ? null : { theme };
        }
        if (sql.includes("FROM agent_tokens")) return { n: 0 };
        if (sql.includes("FROM mcp_calls")) return { n: 0 };
        return null;
      },
      run: async () => {
        if (sql.includes("INSERT INTO settings")) {
          if (sql.includes("oauth_state")) {
            this.settings.set("oauth_state", { value: String(args[0]), updatedAt: Number(args[1]) });
          } else {
            this.settings.set(String(args[0]), { value: String(args[1]), updatedAt: Number(args[2]) });
          }
        }
        if (sql.includes("DELETE FROM settings")) {
          this.settings.delete(sql.includes("oauth_state") ? "oauth_state" : String(args[0]));
        }
        if (sql.includes("INSERT INTO user_preferences")) this.prefs.set(String(args[0]), String(args[1]));
        return { meta: { last_row_id: 1 } };
      },
      all: async () => ({ results: [] }),
    };
    return stmt;
  }
}

const SETUP_TOKEN = "test-setup-token-value";
const issuer = "https://example.cloudflareaccess.com";
const pair = await generateKeyPair("RS256");
const publicKey = { ...await exportJWK(pair.publicKey), kid: "fixture" };
async function signedHeaders(aud = "dashboard") {
  const assertion = await new SignJWT({ email: "owner@example.com" })
    .setProtectedHeader({ alg: "RS256", kid: "fixture" }).setIssuer(issuer)
    .setSubject("owner").setAudience(aud).setExpirationTime("10m").sign(pair.privateKey);
  vi.stubGlobal("fetch", async () => Response.json({ keys: [publicKey] }));
  return { "cf-access-jwt-assertion": assertion };
}

function makeEnv(db: FakeD1, over: Partial<Env> = {}): Env {
  return { ASSETS: files, DB: db as unknown as D1Database, DEPLOYMENT_SECRET: "backend-test-secret", ACCESS_TEAM_DOMAIN: issuer, ACCESS_ADMIN_AUD: "dashboard", ...over };
}

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

function call(env: Env, path: string, init: RequestInit = {}): Promise<Response> {
  return worker.fetch(new Request(`https://x.test${path}`, init), env, ctx);
}

function jsonInit(method: string, body: unknown, headers: Record<string, string> = {}): RequestInit {
  return { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) };
}

async function loginCookie(env: Env): Promise<string> {
  const res = await call(env, "/api/login", jsonInit("POST", { token: SETUP_TOKEN }));
  expect(res.status).toBe(200);
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  expect(cookie.startsWith("ew_setup=")).toBe(true);
  return cookie;
}

afterEach(() => vi.unstubAllGlobals());

describe("JSON request boundaries", () => {
  it.each(["/api/login", "/api/workspace/list_sites", "/api/reports/pagespeed_run"])(
    "returns 413 without contacting a provider for oversized input on %s", async path => {
      const env = makeEnv(new FakeD1(), { SETUP_TOKEN });
      const cookie = await loginCookie(env);
      const provider = vi.fn();
      vi.stubGlobal("fetch", provider);
      const res = await call(env, path, jsonInit("POST", { value: "🟣".repeat(65536) }, { cookie }));
      expect(res.status).toBe(413);
      expect(await res.json()).toMatchObject({ error: expect.stringContaining("smaller batch") });
      expect(provider).not.toHaveBeenCalled();
    },
  );

  it("preserves authentication and routing checks before reading a workspace payload", async () => {
    const env = makeEnv(new FakeD1(), { SETUP_TOKEN });
    const body = { value: "z".repeat(300000) };
    const path = "/api/workspace/list_sites";
    expect((await call(env, path, jsonInit("POST", body))).status).toBe(401);
    const cookie = await loginCookie(env);
    expect((await call(env, path, jsonInit("POST", body, { cookie, origin: "https://other.test" }))).status).toBe(403);
    expect((await call(env, "/api/workspace/unknown", jsonInit("POST", body, { cookie }))).status).toBe(404);
  });
});

describe("SPA fallback routing", () => {
  const env = () => makeEnv(new FakeD1());

  it("serves the app shell for / and deep client routes", async () => {
    for (const path of ["/", "/connections/google-search-console", "/tokens", "/connections/google-search-console?connected=google"]) {
      const res = await call(env(), path);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(await res.text()).toBe(UI_HTML);
    }
  });

  it("serves the shell for HEAD deep paths and keeps security headers", async () => {
    const res = await call(env(), "/settings/profile", { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.body).toBeNull();
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("authorizes the exact shipped dashboard script", async () => {
    const res = await call(env(), "/reports");
    const html = await res.text();
    const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
    expect(script).toBeTruthy();
    const hash = createHash("sha256").update(script!).digest("base64");
    const directive = res.headers.get("content-security-policy")?.split(";").find(s => s.trim().startsWith("script-src"));
    expect(directive).toContain(`'sha256-${hash}'`);
    const hashes = Object.values(UI_ASSETS).map(code => createHash("sha256").update(code).digest("base64"));
    expect(directive?.trim()).toBe("script-src " + [hash, ...hashes].map(value => "'sha256-" + value + "'").join(" "));
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(Object.keys(UI_ASSETS).length).toBe(5);
    expect(html).not.toContain("Workspace overview");
  });

  it("uses a static loading hint without reflecting credentials or granting access", async () => {
    const setup = makeEnv(new FakeD1(), { SETUP_TOKEN });
    for (const headers of [{ cookie: "ew_setup=invalid" }, { "cf-access-jwt-assertion": "invalid" }]) {
      const res = await call(setup, "/sites", { headers: new Headers(Object.entries(headers)) });
      expect(await res.text()).toBe(UI_HTML.replace("<html ", "<html data-preload "));
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    const denied = await call(setup, "/api/status", { headers: { cookie: "ew_setup=invalid" } });
    expect(denied.status).toBe(401);
  });

  it("serves only the signed scripts at immutable content addresses", async () => {
    expect(readdirSync(staticRoot).sort()).toEqual(Object.values(UI_ASSET_FILES).map(f=>f.slice(1)).sort());
    const code = UI_HTML + Object.values(UI_ASSETS).join("\n");
    for (const [path, source] of Object.entries(UI_ASSETS)) {
      const digest = createHash("sha256").update(source).digest();
      expect(path).toMatch(new RegExp("^/assets/[a-z]+-" + digest.toString("hex").slice(0,32) + "\\.js$"));
      expect(code).toContain(path);
      expect(code).toContain("sha256-" + digest.toString("base64"));
      const asset = await call(env(), path);
      expect(asset.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
      expect(asset.headers.get("x-content-type-options")).toBe("nosniff");
      expect(asset.headers.get("cross-origin-resource-policy")).toBe("same-origin");
      expect(asset.headers.get("content-type")).toContain("text/javascript");
      expect(await asset.text()).toBe(source);
      expect((await call(env(), path, { method: "HEAD" })).body).toBeNull();
      expect((await call(env(), path, { method: "POST" })).status).toBe(404);
      expect((await call(env(), path.replace("-","-old-"))).status).toBe(404);
    }
  });

  it("isolates static storage, keeps hashed routes private and fails closed on missing assets",async()=>{
    const path = Object.keys(UI_ASSET_FILES)[0]!;
    const res = await call(env(),path+"?cache=off",{headers:{ cookie:"user=session", authorization:"Bearer example" }});
    expect(await res.text()).toBe(UI_ASSETS[path]);
    expect((await call(env(),UI_ASSET_FILES[path]!)).status).toBe(404);
    for (const ASSETS of [undefined,{fetch:async()=>new Response("missing",{status:404})} as unknown as Fetcher]) {
      const missing = await call({...env(),ASSETS},path);
      expect(missing.status).toBe(503);
      expect(missing.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("keeps unknown /api paths as JSON 404, not the shell", async () => {
    const res = await call(env(), "/api/does-not-exist", { headers: await signedHeaders() });
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ error: "Not found." });
  });

  it("reports the same release in /health, the package and the MCP manifest", async () => {
    const res = await call(env(), "/health");
    expect(res.status).toBe(200);
    const { version } = JSON.parse(readFileSync("package.json", "utf8"));
    expect(JSON.parse(readFileSync("server.json", "utf8")).version).toBe(version);
    expect(await res.json()).toEqual({ ok: true, name: "edge-webmaster", version });
  });

  it("404s static-looking asset paths and non-GET unknown paths", async () => {
    for (const path of ["/missing-icon.ico", "/assets/main.js", "/robots.txt", "/styles.css"]) {
      const res = await call(env(), path);
      expect(res.status).toBe(404);
      expect(res.headers.get("content-type")).not.toContain("text/html");
    }
    const post = await call(env(), "/connections/anything", { method: "POST" });
    expect(post.status).toBe(404);
  });
});

describe("/api/me, preferences and logout", () => {
  it("separates agent and administrator identities", async () => {
    const env = makeEnv(new FakeD1(), { ACCESS_MCP_AUD: "agents" });
    const headers = await signedHeaders("agents");
    expect((await call(env, "/api/me", { headers })).status).toBe(401);
    const rpc = jsonInit("POST", { jsonrpc: "2.0", id: 1, method: "tools/list" }, headers);
    expect((await call(env, "/mcp", rpc)).status).toBe(200);
    expect((await call(env, "/api/me", { headers: { "cf-access-authenticated-user-email": "owner@example.com" } })).status).toBe(401);
  });

  it("reports the Access identity and defaults theme to system", async () => {
    const env = makeEnv(new FakeD1(), { SETUP_TOKEN });
    const res = await call(env, "/api/me", { headers: await signedHeaders() });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      email: "owner@example.com",
      identity: "access",
      preferences: { theme: "system" },
    });
  });

  it("reports the setup-token identity after login, and locks setup before configuration", async () => {
    const env = makeEnv(new FakeD1(), { SETUP_TOKEN });
    const cookie = await loginCookie(env);
    const res = await call(env, "/api/me", { headers: { cookie } });
    expect(await res.json()).toEqual({ email: null, identity: "setup-token", preferences: { theme: "system" } });

    const open = await call(makeEnv(new FakeD1()), "/api/me");
    expect(open.status).toBe(401);
  });

  it("gates /api/me when unauthenticated", async () => {
    const env = makeEnv(new FakeD1(), { SETUP_TOKEN });
    const res = await call(env, "/api/me");
    expect(res.status).toBe(401);
  });

  it("round-trips a theme per identity and rejects invalid themes", async () => {
    const env = makeEnv(new FakeD1(), { SETUP_TOKEN });
    const put = await call(env, "/api/preferences", jsonInit("PUT", { theme: "dark" }, await signedHeaders()));
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({ ok: true, preferences: { theme: "dark" } });
    const me = await call(env, "/api/me", { headers: await signedHeaders() });
    expect(((await me.json()) as { preferences: { theme: string } }).preferences.theme).toBe("dark");

    const cookie = await loginCookie(env);
    const other = await call(env, "/api/me", { headers: { cookie } });
    expect(((await other.json()) as { preferences: { theme: string } }).preferences.theme).toBe("system");

    const bad = await call(env, "/api/preferences", jsonInit("PUT", { theme: "neon" }, await signedHeaders()));
    expect(bad.status).toBe(400);
    const missing = await call(env, "/api/preferences", jsonInit("PUT", {}, await signedHeaders()));
    expect(missing.status).toBe(400);
  });

  it("logout clears the ew_setup cookie", async () => {
    const env = makeEnv(new FakeD1(), { SETUP_TOKEN });
    const res = await call(env, "/api/logout", { method: "POST", headers: await signedHeaders() });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("ew_setup=;");
    expect(setCookie).toContain("Max-Age=0");
    expect(setCookie).toContain("Path=/");
  });
});

describe("/setup-agent.md", () => {
  it("401s as plain text when unauthenticated", async () => {
    const env = makeEnv(new FakeD1(), { SETUP_TOKEN });
    const res = await call(env, "/setup-agent.md");
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("text/plain");
  });

  it("serves a self-config doc with the request origin and no real token", async () => {
    const env = makeEnv(new FakeD1(), { SETUP_TOKEN });
    const res = await call(env, "/setup-agent.md", { headers: await signedHeaders() });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/markdown");
    const body = await res.text();
    expect(body).toContain("https://x.test/mcp");
    expect(body).toContain("Authorization: Bearer <YOUR_TOKEN>");
    expect(body).toContain("search_tools");
    expect(body).toContain("execute");
    expect(body).not.toContain(SETUP_TOKEN);
  });

  it("prefers PUBLIC_URL for the instance origin", async () => {
    const env = makeEnv(new FakeD1(), { SETUP_TOKEN, PUBLIC_URL: "https://webmaster.example.com" });
    const res = await call(env, "/setup-agent.md", { headers: await signedHeaders() });
    expect(await res.text()).toContain("https://webmaster.example.com/mcp");
  });
});

describe("dashboard reports", () => {
  it("returns a mobile score using the configured pack and keeps write tools off the report route", async () => {
    const env = makeEnv(new FakeD1(), { SETUP_TOKEN });
    const cookie = await loginCookie(env);
    vi.stubGlobal("fetch", async (url: string) => {
      expect(new URL(url).searchParams.get("url")).toBe("https://example.com/");
      return Response.json({ lighthouseResult: { categories: { performance: { score: 0.93 } } } });
    });
    const input = jsonInit("POST", { url: "https://example.com/", strategy: "mobile" }, { cookie });
    const res = await call(env, "/api/reports/pagespeed_run", input);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ result: { result: { score: 0.93 } } });
    expect((await call(env, "/api/reports/gsc_submit_sitemap", input)).status).toBe(404);
  });
});

describe("google callback redirect", () => {
  it("redirects to the path-routed connections page after a successful exchange", async () => {
    const db = new FakeD1();
    const env = makeEnv(db, { SETUP_TOKEN });
    await Effect.runPromise(putCredential(env, "google_oauth_client", { client_id: "cid", client_secret: "sec" }));
    db.settings.set("oauth_state", { value: "st_test", updatedAt: nowSec() });
    vi.stubGlobal("fetch", async () =>
      new Response(JSON.stringify({ refresh_token: "rt", access_token: "at", expires_in: 3600 }), {
        headers: { "content-type": "application/json" },
      }),
    );
    const res = await call(env, "/auth/google/callback?code=abc&state=st_test");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/connections/google-search-console?connected=google");
  });
});

describe("IndexNow ownership and URL submissions", () => {
  it("accepts the documented 10,000 URL dashboard batch in one request", async () => {
    const env = makeEnv(new FakeD1(), { SETUP_TOKEN });
    const cookie = await loginCookie(env);
    const site_url = "https://www.example.com/";
    const urls = Array.from({ length: 10000 }, (_, i) => site_url + "documents/" + i);
    await Effect.runPromise(putCredential(env, "indexnow:" + site_url, "fixture-key"));
    const upstream = vi.fn(async () => new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", upstream);
    const result = await call(env, "/api/connectors/indexnow/submit", jsonInit("POST", { site_url, urls }, { cookie }));
    expect(await result.json()).toMatchObject({ status: 202, submitted: 10000 });
    expect(upstream).toHaveBeenCalledOnce();
  });

  it("verifies the root key before saving and rejects cross-origin batches before notifying IndexNow", async () => {
    const env = makeEnv(new FakeD1(), { SETUP_TOKEN });
    const cookie = await loginCookie(env);
    const key = "abcd1234";
    const site = "https://www.example.com/";
    const request = (action: string, body: unknown) =>
      call(env, "/api/connectors/indexnow/" + action, jsonInit("POST", body, { cookie }));
    const upstream = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === site + "wrongkey.txt") return new Response("incorrect contents");
      if (url === site + key + ".txt") return new Response(key);
      expect(url).toBe("https://api.indexnow.org/indexnow");
      expect(JSON.parse(typeof init?.body === "string" ? init.body : "")).toEqual({ host: "www.example.com", key, urlList: [site + "changed"] });
      return new Response(null, { status: 202 });
    });
    vi.stubGlobal("fetch", upstream);
    expect((await request("configure", { site_url: site, api_key: "wrongkey" })).status).toBe(400);
    expect((await request("configure", { site_url: site, api_key: key })).status).toBe(200);
    upstream.mockClear();
    expect((await request("submit", { site_url: site, urls: [site + "ok", "https://example.org/"] })).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
    const result = await request("submit", { site_url: site, urls: [site + "changed"] });
    expect(await result.json()).toMatchObject({ status: 202, submitted: 1 });
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});


it.each([{ body: null }, { body: [] }, { body: "not an object" }])("rejects non-object token requests before issuing a token (%j)", async ({ body }) => {
  const env = makeEnv(new FakeD1(), { SETUP_TOKEN });
  const cookie = await loginCookie(env);
  const res = await call(env, "/api/tokens", jsonInit("POST", body, { cookie }));
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ error: "Expected a JSON object." });
});
