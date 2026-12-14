import type { Grants } from "./grants";
import type { AccessMode, Env } from "./registry";
import { restricted, storedPermission, type Permission } from "./policy";
import { nowSec, randomToken, sha256Hex } from "./util";

export interface AgentToken {
  mode?: AccessMode;
  policy?: unknown;
  grants?: Grants | null;
  id: string;
  name: string;
  scope: "read" | "write";
}

export async function createAgentToken(
  env: Env,
  name: string,
  permission: Permission,
  expiresAt: number,
): Promise<{ token: string; record: AgentToken & { expires_at: number } }> {
  const token = randomToken("ew_");
  const { scope, grants, policy } = storedPermission(permission);
  const id = randomToken("tok_").slice(0, 16);
  await env.DB.prepare(
    "INSERT INTO agent_tokens (id, name, token_hash, scope, created_at, grants, expires_at, policy) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
  )
    .bind(id, name, await sha256Hex(token), scope, nowSec(), JSON.stringify(grants), expiresAt, policy && JSON.stringify(policy))
    .run();
  return { token, record: { id, name, ...permission, expires_at: expiresAt } };
}

export async function authenticateAgentToken(env: Env, raw: string): Promise<AgentToken | null> {
  if (!raw.startsWith("ew_")) return null;
  return lookupToken(env, "token_hash", await sha256Hex(raw));
}

export function tokenStillActive(env: Env, tokenId: string): Promise<AgentToken | null> {
  return lookupToken(env, "id", tokenId);
}

async function lookupToken(env: Env, column: "id" | "token_hash", value: string): Promise<AgentToken | null> {
  const row = await env.DB.prepare(
    `SELECT id, name, scope, grants, policy FROM agent_tokens WHERE ${column} = ?1 AND (expires_at IS NULL OR expires_at > ?2)`,
  ).bind(value, nowSec()).first<{ id: string; name: string; scope: string; grants: string | null; policy: string | null }>();
  if (!row) return null;
  try {
    const permission = row.policy !== null ? restricted(JSON.parse(row.policy)) : {
      scope: row.scope === "write" ? "write" as const : "read" as const, grants: JSON.parse(row.grants ?? "null"),
    };
    return permission && { id: row.id, name: row.name, ...permission };
  } catch { return null; }
}

export async function listAgentTokens(env: Env): Promise<Record<string, unknown>[]> {
  const res = await env.DB.prepare(
    "SELECT id, name, scope, grants, policy, created_at, last_used_at, expires_at FROM agent_tokens ORDER BY created_at DESC",
  ).all<Record<string, unknown>>();
  return res.results.map(({ policy, ...row }) => {
    const grants = typeof row.grants === "string" ? JSON.parse(row.grants) : null;
    const settings = typeof policy === "string" ? restricted(JSON.parse(policy)) : { mode: "direct" };
    return { ...row, grants, ...settings };
  });
}

export async function revokeAgentToken(env: Env, id: string): Promise<void> {
  await env.DB.prepare("DELETE FROM agent_tokens WHERE id = ?1").bind(id).run();
}

export function trackCall(
  ctx: { waitUntil(p: Promise<unknown>): void },
  env: Env,
  tool: string,
  startedAt: number,
  error: string | null,
  tokenId: string,
): void {
  ctx.waitUntil(
    env.DB.prepare(
      "INSERT INTO mcp_calls (tool_name, started_at, duration_ms, success, error, token_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )
      .bind(tool, Math.floor(startedAt / 1000), Date.now() - startedAt, error ? 0 : 1, error, tokenId)
      .run()
      .catch(() => {}),
  );
}

export function audit(
  ctx: { waitUntil(p: Promise<unknown>): void },
  env: Env,
  actor: string,
  action: string,
  detail: string,
): void {
  ctx.waitUntil(
    env.DB.prepare("INSERT INTO audit_log (ts, actor, action, detail) VALUES (?1, ?2, ?3, ?4)")
      .bind(nowSec(), actor, action, detail.slice(0, 500))
      .run()
      .catch(() => {}),
  );
}

export async function touchToken(
  ctx: { waitUntil(p: Promise<unknown>): void },
  env: Env,
  tokenId: string,
): Promise<void> {
  ctx.waitUntil(
    env.DB.prepare("UPDATE agent_tokens SET last_used_at = ?1 WHERE id = ?2")
      .bind(nowSec(), tokenId)
      .run()
      .catch(() => {}),
  );
}
