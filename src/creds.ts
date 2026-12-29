import * as Effect from "effect/Effect";
import { operation, program, database, cryptoIO, sha256Hex, type Program, type Steps } from "./effects/program";
import { b64ToBytes, bytesToB64, OpError } from "./util";

// Upstream credentials live in D1 settings, AES-GCM wrapped under a key
// derived from DEPLOYMENT_SECRET (falling back to SETUP_TOKEN). Plaintext
// credentials are never logged, returned by any API, or placed in the sandbox.

const wrapKey = operation(function* (secret: string): Steps<CryptoKey> {
  const digest = yield* cryptoIO(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)));
  return yield* cryptoIO(() => crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]));
});

function deploymentSecret(env: { DEPLOYMENT_SECRET?: string; SETUP_TOKEN?: string }): string {
  const secret = env.DEPLOYMENT_SECRET || env.SETUP_TOKEN || "";
  if (!secret) throw new OpError("DEPLOYMENT_SECRET (or SETUP_TOKEN) is not configured on this worker.");
  return secret;
}

export const sealSecret = operation(function* (env: object, plaintext: string): Steps<string> {
  const key = yield* wrapKey(deploymentSecret(env as { DEPLOYMENT_SECRET?: string }));
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = yield* cryptoIO(() => crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext),
  ));
  return `${bytesToB64(iv)}.${bytesToB64(new Uint8Array(ct))}`;
});

export const openSecret = operation(function* (env: object, sealed: string): Steps<string> {
  const [ivPart, ctPart] = sealed.split(".");
  if (!ivPart || !ctPart) throw new OpError("Stored credential is malformed.");
  const key = yield* wrapKey(deploymentSecret(env as { DEPLOYMENT_SECRET?: string }));
  const pt = yield* cryptoIO(() => crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBytes(ivPart) },
    key,
    b64ToBytes(ctPart),
  ));
  return new TextDecoder().decode(pt);
});

export function getCredential<T>(env: CredEnv, key: string): Program<T | null> {
  return program(function* () {
    const sealed = env.credentialSnapshot ? env.credentialSnapshot.get("cred:" + key) :
      (yield* database(() => env.DB.prepare("SELECT value FROM settings WHERE key = ?1").bind("cred:" + key).first<{ value: string }>()))?.value;
    if (!sealed) return null;
    const text = yield* Effect.orElseSucceed(openSecret(env, sealed), () => null);
    if (!text) return null;
    try {
      return JSON.parse(text) as T;
    } catch {
      return null;
    }
  });
}

export const putCredential = operation(function* (env: CredEnv, key: string, value: unknown): Steps<void> {
  const sealed = yield* sealSecret(env, JSON.stringify(value));
  yield* database(() => env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  )
    .bind(`cred:${key}`, sealed, Math.floor(Date.now() / 1000))
    .run());
});

export const deleteCredential = operation(function* (env: CredEnv, key: string): Steps<void> {
  yield* database(() => env.DB.prepare("DELETE FROM settings WHERE key = ?1").bind(`cred:${key}`).run());
});

export interface CredEnv {
  credentialSnapshot?: ReadonlyMap<string, string>;
  DB: D1Database;
  DEPLOYMENT_SECRET?: string;
  SETUP_TOKEN?: string;
}

// One read keeps the credentials consistent across a multi-step operation.
// The sort order is also used for the approved submission digest.
export const snapshotCredentials = operation(function* ({ DB, DEPLOYMENT_SECRET, SETUP_TOKEN }: CredEnv, keys: readonly string[]) {
  const { results } = yield* database(() => DB.prepare(
    "SELECT key,value FROM settings WHERE key IN (SELECT value FROM json_each(?1)) ORDER BY key",
  ).bind(JSON.stringify(keys)).all<{ key: string; value: string }>());
  const credentialSnapshot = new Map(results.map(row => [row.key, row.value]));
  return { DB, DEPLOYMENT_SECRET, SETUP_TOKEN, credentialSnapshot };
});

export const cacheGet = operation(function* (env: { DB: D1Database }, key: string): Steps<string | null> {
  const hash = yield* sha256Hex(key);
  const row = yield* database(() => env.DB.prepare(
    "SELECT body, expires_at FROM response_cache WHERE key_hash = ?1",
  )
    .bind(hash)
    .first<{ body: string; expires_at: number }>());
  if (!row || row.expires_at < Math.floor(Date.now() / 1000)) return null;
  return row.body;
});

export const cachePut = operation(function* (env: { DB: D1Database }, key: string, body: string, ttlSec: number): Steps<void> {
  const hash = yield* sha256Hex(key);
  yield* Effect.ignore(database(() => env.DB.prepare(
    "INSERT INTO response_cache (key_hash, body, expires_at) VALUES (?1, ?2, ?3) ON CONFLICT(key_hash) DO UPDATE SET body = excluded.body, expires_at = excluded.expires_at",
  )
    .bind(hash, body, Math.floor(Date.now() / 1000) + ttlSec)
    .run()));
});
