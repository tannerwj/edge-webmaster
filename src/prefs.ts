import * as Effect from "effect/Effect";
import { operation, database, sha256Hex, type Steps } from "./effects/program";
import { accessEmail } from "./access";
import type { Env } from "./registry";
import { nowSec, timingSafeEqual } from "./util";

export type Theme = "light" | "dark" | "system";
export type IdentityKind = "access" | "setup-token";

export interface Identity {
  email: string | null;
  identity: IdentityKind;
  key: string;
}

export function isTheme(v: unknown): v is Theme {
  return v === "light" || v === "dark" || v === "system";
}

export function sessionCookieValue(env: Env) {
  return sha256Hex("session:" + (env.SETUP_TOKEN ?? ""));
}

export function setupSessionCookie(req: Request): string | null {
  const cookie = req.headers.get("cookie") ?? "";
  const match = cookie.match(/(?:^|;\s*)ew_setup=([A-Za-z0-9+/=_-]+)/);
  return match?.[1] ?? null;
}

export const hasSetupSession = operation(function* (req: Request, env: Env): Steps<boolean> {
  const value = setupSessionCookie(req);
  return Boolean(env.SETUP_TOKEN) && value !== null && timingSafeEqual(value, yield* sessionCookieValue(env));
});

export const resolveIdentity = operation(function* (req: Request, env: Env): Steps<Identity | null> {
  const email = yield* accessEmail(req, env, env.ACCESS_ADMIN_AUD);
  if (email) return { email, identity: "access", key: email };
  if (yield* hasSetupSession(req, env)) return { email: null, identity: "setup-token", key: "setup-token" };
  return null;
});

export const getTheme = operation(function* (env: Env, identityKey: string): Steps<Theme> {
  const row = yield* Effect.orElseSucceed(database(() => env.DB.prepare("SELECT theme FROM user_preferences WHERE identity_key = ?1")
    .bind(identityKey)
    .first<{ theme: string }>()), () => null);
  return isTheme(row?.theme) ? row.theme : "system";
});

export const setTheme = operation(function* (env: Env, identityKey: string, theme: Theme): Steps<void> {
  yield* database(() => env.DB.prepare(
    "INSERT INTO user_preferences (identity_key, theme, updated_at) VALUES (?1, ?2, ?3) " +
      "ON CONFLICT(identity_key) DO UPDATE SET theme = excluded.theme, updated_at = excluded.updated_at",
  )
    .bind(identityKey, theme, nowSec())
    .run());
});
