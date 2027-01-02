import * as Effect from "effect/Effect";
import { runRequest } from "./effects/worker";
import { operation, platform, type Steps } from "./effects/program";
import { handleApi, handleGoogleCallback, handleSetupAgentDoc } from "./api";
import { setupSessionCookie } from "./prefs";
import { handleMcp, VERSION } from "./mcp";
import type { Env } from "./registry";
import { UI_ASSET_FILES, UI_HTML, UI_SCRIPT_HASHES } from "./frontend.gen";

import { publicInfo } from "../web/public-info";

export { WebmasterCodeSandbox } from "./sandbox";

declare const __REVISION__: string;
const revision = typeof __REVISION__ === "string" ? __REVISION__ : undefined;

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy":
    `default-src 'self'; script-src ${UI_SCRIPT_HASHES.map(hash => "'" + hash + "'").join(" ")}; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'`,
};

function withHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  return out;
}

function isSpaPath(path: string): boolean {
  if (path.startsWith("/api/") || path.startsWith("/mcp")) return false;
  return !/\.[A-Za-z0-9]+$/.test(path);
}

export default {
  fetch(req: Request, env: Env, ctx: ExecutionContext) {
    const response = Effect.catchCause(routeRequest(req, env, ctx), () =>
      Effect.succeed(withHeaders(new Response("The request could not be completed.", { status: 500 }))));
    return runRequest(response, req.signal);
  },
};

const routeRequest = operation(function* (req: Request, env: Env, ctx: ExecutionContext): Steps<Response> {
  if (env.OAUTH_KV) {
    const { routeAgentOAuth } = yield* platform(() => import("./agent-oauth"));
    const oauth = routeAgentOAuth(req, env, ctx);
    if (oauth) return yield* oauth;
  }
  const url = new URL(req.url);
  const path = url.pathname;
  let res: Response;
  if (path === "/favicon.ico" || path === "/apple-touch-icon.png" || path === "/about" || path.startsWith("/about/")) {
    res = publicInfo(path, req.method);
  } else if (path === "/mcp" || path === "/mcp/" || path === "/mcp/token") {
    res = yield* handleMcp(req, env, ctx);
  } else if (path === "/auth/google/callback") {
    res = yield* handleGoogleCallback(req, env);
  } else if (path.startsWith("/api/")) {
    res = yield* handleApi(req, env, ctx, path);
  } else if (path === "/health") {
    res = new Response(JSON.stringify({ ok: true, name: "edge-webmaster", version: VERSION, revision }), {
      headers: { "content-type": "application/json" },
    });
  } else if (path === "/.well-known/oauth-protected-resource/mcp") {
    res = new Response(
      JSON.stringify({
        resource: `${url.origin}/mcp`,
        authorization_servers: env.ACCESS_MCP_AUD && env.ACCESS_TEAM_DOMAIN ? [url.origin] : [],
        bearer_methods_supported: ["header"],
      }),
      { headers: { "content-type": "application/json" } },
    );
  } else if (path === "/setup-agent.md") {
    res = yield* handleSetupAgentDoc(req, env);
  } else {
    res = yield* dashboard(path, req, env);
  }
  return withHeaders(res);
});

const script = operation(function* (path: string, req: Request, env: Env) {
  const file = new URL(UI_ASSET_FILES[path]!, req.url);
  const asset = yield* platform(() => env.ASSETS?.fetch(file.href, { method: req.method, redirect: "manual", signal: req.signal }));
  if (asset?.status !== 200) return new Response("Dashboard script unavailable", {
    status: 503, headers: { "cache-control": "no-store" },
  });
  return new Response(req.method === "HEAD" ? null : asset.body, {
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      "cache-control": "private, max-age=31536000, immutable",
      "cross-origin-resource-policy": "same-origin",
    },
  });
});

const dashboard = operation(function* (path: string, req: Request, env: Env): Steps<Response> {
  const method = req.method;
  if (method === "GET" || method === "HEAD") {
    if (Object.hasOwn(UI_ASSET_FILES, path)) return yield* script(path, req, env);
    if (isSpaPath(path)) return new Response(method === "HEAD" ? null : shell(req), {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  }
  return new Response("Not found", { status: 404 });
});

// A cookie or Access header can start static downloads early. Only the API verifies identity.
function shell(req: Request) {
  const hint = setupSessionCookie(req) || req.headers.has("cf-access-jwt-assertion");
  return hint ? UI_HTML.replace("<html ", "<html data-preload ") : UI_HTML;
}
