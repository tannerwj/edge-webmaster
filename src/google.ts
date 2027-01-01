import * as Context from "effect/Context";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import { deadline, HttpStatusError, providerJson, request } from "./effects/http";
import * as Effect from "effect/Effect";
import { operation, program, type Program, cryptoIO, sha256Hex, fail, type Steps } from "./effects/program";
import { getCredential, putCredential } from "./creds";
import type { Env } from "./registry";
import { b64url, isRecord, OpError, pemToBytes, str } from "./util";

export const GOOGLE_CREDENTIAL_KEYS = ["cred:google_oauth_tokens", "cred:google_oauth_client", "cred:google_service_account"] as const;

export interface GoogleOAuthClient {
  client_id: string;
  client_secret: string;
}
export interface GoogleOAuthTokens {
  refresh_token: string;
  access_token?: string;
  expires_at?: number;
}
export interface GoogleServiceAccount {
  client_email: string;
  private_key: string;
}

export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/webmasters",
  "https://www.googleapis.com/auth/siteverification.verify_only",
  "https://www.googleapis.com/auth/analytics.readonly",
  "https://www.googleapis.com/auth/analytics.edit",
];

export type GoogleAuthSource = "oauth" | "service_account";

export interface GoogleConnectionState {
  oauth_client_saved: boolean;
  oauth_client_id_masked: string | null;
  oauth_signed_in: boolean;
  oauth_needs_sign_in: boolean;
  service_account_saved: boolean;
  service_account_email: string | null;
  needs_sign_in: boolean;
  active_method: GoogleAuthSource | null;
}

const GOOGLE_CLIENT_SUFFIX = ".apps.googleusercontent.com";

export function maskGoogleClientId(id: string): string {
  if (id.endsWith(GOOGLE_CLIENT_SUFFIX)) {
    const prefix = id.slice(0, -GOOGLE_CLIENT_SUFFIX.length);
    return `${prefix.slice(0, 4)}…apps.googleusercontent.com`;
  }
  if (id.length <= 4) return "…";
  if (id.length <= 8) return `${id.slice(0, 2)}…`;
  return `${id.slice(0, 4)}…${id.slice(-4)}`;
}

function settings(env: Env) {
  return {
    client: getCredential<GoogleOAuthClient>(env, "google_oauth_client"),
    tokens: getCredential<GoogleOAuthTokens>(env, "google_oauth_tokens"),
    account: getCredential<GoogleServiceAccount>(env, "google_service_account"),
  };
}

function settingsFor(env: Env) {
  return Effect.map(Reads, scope => scope?.env === env ? scope.settings : settings(env));
}

export const googleConfigured = operation(function* (env: Env) {
  const saved = yield* settingsFor(env);
  const [tokens, sa] = yield* Effect.all([saved.tokens, saved.account], { concurrency: 2 });
  return Boolean(tokens?.refresh_token || sa?.client_email);
});

export const googleConnectionState = operation(function* (env: Env): Steps<GoogleConnectionState> {
  const saved = yield* settingsFor(env);
  const [client, tokens, sa] = yield* Effect.all([saved.client, saved.tokens, saved.account], { concurrency: 3 });
  const oauthClientSaved = Boolean(client?.client_id);
  const oauthSignedIn = Boolean(tokens?.refresh_token);
  const oauthNeedsSignIn = oauthClientSaved && !oauthSignedIn;
  const serviceAccountSaved = Boolean(sa?.client_email);
  return {
    oauth_client_saved: oauthClientSaved,
    oauth_client_id_masked: client?.client_id ? maskGoogleClientId(client.client_id) : null,
    oauth_signed_in: oauthSignedIn,
    oauth_needs_sign_in: oauthNeedsSignIn,
    service_account_saved: serviceAccountSaved,
    service_account_email: sa?.client_email ?? null,
    needs_sign_in: oauthNeedsSignIn && !serviceAccountSaved,
    active_method: oauthSignedIn ? "oauth" : serviceAccountSaved ? "service_account" : null,
  };
});

export function googleRedirectUri(env: Env, origin: string): string {
  const base = env.PUBLIC_URL || origin;
  return `${base.replace(/\/$/, "")}/auth/google/callback`;
}

export const googleAuthUrl = operation(function* (env: Env, origin: string, state: string): Steps<string> {
  const client = yield* getCredential<GoogleOAuthClient>(env, "google_oauth_client");
  if (!client?.client_id) return yield* fail("Save the Google OAuth client ID and secret first.");
  const params = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: googleRedirectUri(env, origin),
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
});

const tokenRequest = (fields: Record<string, string>) => request("https://oauth2.googleapis.com/token", {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(fields),
}, res => program(function* () {
  const value = yield* providerJson(res, "Google OAuth", 64 * 1024);
  const data = isRecord(value) ? value : {};
  return { data, ok: res.ok, status: res.status };
}));

export class GoogleTokenError extends OpError {
  readonly code: "invalid_grant" | "invalid_client" | null;

  constructor(source: GoogleAuthSource, readonly status: number, error: unknown) {
    const code = (status === 400 || status === 401) && (error === "invalid_grant" || error === "invalid_client")
      ? error : null;
    const operation = source === "oauth" ? "token refresh" : "service-account token";
    super("Google " + operation + " failed (" + status + ")" + (code ? ": " + code : "") + ".");
    this.code = code;
  }
}

export const exchangeGoogleCode = operation(function* (env: Env, origin: string, code: string): Steps<void> {
  const client = yield* getCredential<GoogleOAuthClient>(env, "google_oauth_client");
  if (!client) return yield* fail("Google OAuth client is not configured.");
  const { data, ok, status } = yield* tokenRequest({
    code,
    client_id: client.client_id,
    client_secret: client.client_secret,
    redirect_uri: googleRedirectUri(env, origin),
    grant_type: "authorization_code",
  });
  if (!ok || typeof data.refresh_token !== "string" || !data.refresh_token) {
    return yield* fail(`Google token exchange failed (${status}). Re-run consent and allow offline access.`);
  }
  const tokens: GoogleOAuthTokens = {
    refresh_token: data.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + Number(data.expires_in ?? 3600),
  };
  if (typeof data.access_token === "string") tokens.access_token = data.access_token;
  yield* putCredential(env, "google_oauth_tokens", tokens);
  invalidateGoogleTokenCache();
});

interface MintedToken {
  token: string;
  expiresIn: number;
}

let tokenCache: { token: string; expiresAt: number; fingerprint: string } | null = null;

export function invalidateGoogleTokenCache(): void {
  tokenCache = null;
}

const TOKEN_CACHE_SAFETY_SEC = 30;

function cacheMinted(fingerprint: string, minted: MintedToken): string {
  const adjustedSec = minted.expiresIn - TOKEN_CACHE_SAFETY_SEC;
  tokenCache =
    adjustedSec > 0
      ? { token: minted.token, expiresAt: Date.now() + adjustedSec * 1000, fingerprint }
      : null;
  return minted.token;
}

const refreshOAuthToken = operation(function* (client: GoogleOAuthClient, tokens: GoogleOAuthTokens): Steps<MintedToken> {
  const { data, ok, status } = yield* tokenRequest({
    client_id: client.client_id,
    client_secret: client.client_secret,
    refresh_token: tokens.refresh_token,
    grant_type: "refresh_token",
  });
  if (!ok || typeof data.access_token !== "string" || !data.access_token) {
    return yield* Effect.fail(new GoogleTokenError("oauth", status, data.error));
  }
  return { token: data.access_token, expiresIn: Number(data.expires_in ?? 3600) };
});

const serviceAccountToken = operation(function* (sa: GoogleServiceAccount): Steps<MintedToken> {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claim = b64url(
    new TextEncoder().encode(
      JSON.stringify({
        iss: sa.client_email,
        scope: GOOGLE_SCOPES.join(" "),
        aud: "https://oauth2.googleapis.com/token",
        iat: now,
        exp: now + 3600,
      }),
    ),
  );
  const key = yield* cryptoIO(() => crypto.subtle.importKey(
    "pkcs8",
    pemToBytes(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  ));
  const sig = yield* cryptoIO(() => crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(`${header}.${claim}`),
  ));
  const assertion = `${header}.${claim}.${b64url(new Uint8Array(sig))}`;
  const { data, ok, status } = yield* tokenRequest({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  });
  if (!ok || typeof data.access_token !== "string" || !data.access_token) {
    return yield* Effect.fail(new GoogleTokenError("service_account", status, data.error));
  }
  return { token: data.access_token, expiresIn: Number(data.expires_in ?? 3600) };
});

const loadToken = operation(function* (env: Env): Steps<string> {
  const saved = yield* settingsFor(env);
  const tokens = yield* saved.tokens;
  if (tokens?.refresh_token) {
    const client = yield* saved.client;
    if (!client?.client_id || !client.client_secret) return yield* fail("Google OAuth is not connected.");
    const fingerprint = yield* sha256Hex(
      ["oauth", client.client_id, client.client_secret, tokens.refresh_token].join("\n"),
    );
    if (tokenCache && tokenCache.fingerprint === fingerprint && tokenCache.expiresAt > Date.now()) {
      return tokenCache.token;
    }
    return cacheMinted(fingerprint, yield* refreshOAuthToken(client, tokens));
  }
  const sa = yield* saved.account;
  if (!sa?.client_email) return yield* fail("Google is not connected. Open setup and connect Google first.");
  const fingerprint = yield* sha256Hex(["service_account", sa.client_email, sa.private_key].join("\n"));
  if (tokenCache && tokenCache.fingerprint === fingerprint && tokenCache.expiresAt > Date.now()) {
    return tokenCache.token;
  }
  return cacheMinted(fingerprint, yield* serviceAccountToken(sa));
});

interface GoogleReads {
  env: Env;
  settings: ReturnType<typeof settings>;
  token: Program<string>;
  permits: Semaphore.Semaphore;
}

const Reads = Context.Reference<GoogleReads | null>("webmaster/GoogleReads", { defaultValue: () => null });

// Nested report tools share a lazy token and the same concurrency limit.
// Pending work never crosses requests or credential snapshots.
export function withGoogleSession<A>(env: Env, work: Program<A>): Program<A> {
  return program(function* () {
    const existing = yield* Reads;
    if (existing?.env === env) return yield* work;
    const raw = settings(env);
    const saved = {
      client: yield* Effect.cached(raw.client),
      tokens: yield* Effect.cached(raw.tokens),
      account: yield* Effect.cached(raw.account),
    };
    const token = yield* Effect.cached(loadToken(env));
    const permits = yield* Semaphore.make(3);
    return yield* Effect.provideService(work, Reads, { env, settings: saved, token, permits });
  });
}

export function withGoogleReads<A>(env: Env, work: Program<A>) {
  return withGoogleSession(env, deadline(work, 30_000));
}

export const googleAccessToken = operation(function* (env: Env) {
  const scope = yield* Reads;
  return yield* (scope?.env === env ? scope.token : loadToken(env));
});

export class GoogleApiError extends HttpStatusError {
  constructor(readonly code: string, message: string, res: Response) {
    super("Google API " + res.status + ". " + message, res.status, res.headers.has("retry-after"));
  }
}

// Provider diagnostics may contain verification tokens or account IDs.
function googleIssue(url: string, status: number, data: unknown) {
  const error = isRecord(data) && isRecord(data.error) ? data.error : {};
  const reasons = [error.errors, error.details].flatMap(list => Array.isArray(list) ? list.filter(isRecord).map(e => str(e.reason)) : []);
  const has = (...values: string[]) => reasons.some(r => values.includes(r));
  const verification = url.includes("/siteVerification/");
  const analytics = url.startsWith("https://analyticsadmin.");
  const api = verification ? "Site Verification" : analytics ? "Analytics Admin" : url.includes("analyticsdata.") ? "Analytics Data" : "Search Console";
  const scope = verification ? "siteverification.verify_only" : analytics ? "analytics.edit" : api === "Analytics Data" ? "analytics.readonly" : "webmasters";
  if (status === 401) return ["sign_in_required", "Reconnect Google in Connections."] as const;
  if (status === 429 || has("quotaExceeded", "rateLimitExceeded", "dailyLimitExceeded", "userRateLimitExceeded"))
    return ["quota", "Google quota exhausted. Wait before retrying."] as const;
  if (has("SERVICE_DISABLED", "accessNotConfigured")) return ["api_disabled", "Enable the " + api + " API in the Google Cloud project."] as const;
  if (has("ACCESS_TOKEN_SCOPE_INSUFFICIENT", "insufficientPermissions"))
    return ["missing_scope", "Reconnect Google in Connections and allow " + scope + "."] as const;
  if (status === 403) return ["permission_denied", "Check " + api + " access for the connected identity and the " + scope + " scope."] as const;
  if (verification && status === 400 && (has("verificationFailed", "tokenNotFound") ||
      /verification token (could not be found|was not found|is missing)|could not find (the |your )?verification token/i.test(str(error.message))))
    return ["proof_missing", "Google could not confirm the published proof."] as const;
  return ["provider_error", "Check the " + api + " request and provider status."] as const;
}

function googleResponse(res: Response, allowEmpty: boolean, url: string) {
  if (!res.ok) return program(function* () {
    const data = res.status === 400 || res.status === 403 ? yield* Effect.orElseSucceed(providerJson(res, "Google", 32 * 1024), () => null) : null;
    const [code, detail] = googleIssue(url, res.status, data);
    return yield* Effect.fail(new GoogleApiError(code, detail, res));
  });
  return Effect.flatMap(providerJson(res, "Google", 24 * 1024 * 1024, allowEmpty), data =>
    isRecord(data) && !("error" in data) ? Effect.succeed(data) : fail("Google returned an invalid response."));
}

const call = operation(function* (env: Env, url: string, init: RequestInit, report: boolean, accessToken?: string): Steps<Record<string, unknown>> {
  const token = accessToken ?? (yield* googleAccessToken(env));
  const headers = new Headers(init.headers);
  headers.set("authorization", "Bearer " + token);
  headers.set("content-type", "application/json");
  const allowEmpty = init.method === "PUT" || init.method === "DELETE";
  const fetch = request(url, { ...init, headers }, res => googleResponse(res, allowEmpty, url));
  if (!report) return yield* fetch;
  const scope = yield* Reads;
  const read = scope?.env === env ? scope.permits.withPermits(1)(fetch) : fetch;
  return yield* deadline(Effect.retry(read, {
    times: 1,
    schedule: Schedule.spaced(250),
    while: e => e instanceof HttpStatusError && !e.retryAfter && [502, 503, 504].includes(e.status),
  }), 20_000);
});

export function googleFetch(env: Env, url: string, init: RequestInit = {}, accessToken?: string) {
  return call(env, url, init, false, accessToken);
}

// Only Search Analytics and GA4 data queries may repeat a read-only POST.
export function googleReport(env: Env, url: string, body: object, accessToken?: string) {
  return call(env, url, { method: "POST", body: JSON.stringify(body) }, true, accessToken);
}
