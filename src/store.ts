import { background } from "./effects/worker";
import { operation, database, sha256Hex, type Program, type Steps } from "./effects/program";
import type { Grants } from "./grants";
import type { AccessMode, Env } from "./registry";
import type { Onboarding, SubmissionAccess } from "./sites/model";
import { assignmentStatements, assignments, type ConnectionPlan } from "./agent-websites";
import { restricted, storedPermission } from "./policy";
import { nowSec, randomToken } from "./util";

export interface AgentToken {
  onboarding?: Onboarding;
  submissions?: SubmissionAccess;
  mode?: AccessMode;
  policy?: unknown;
  grants?: Grants | null;
  id: string;
  name: string;
  scope: "read" | "write";
}

export const createAgentToken = operation(function* (env: Env, name: string, plan: ConnectionPlan, expiresAt: number) {
  const permission = plan.primary;
  const token = randomToken("ew_");
  const { scope, grants, policy } = storedPermission(permission);
  const id = randomToken("tok_").slice(0, 16);
  const tokenHash = yield* sha256Hex(token);
  yield* database(() => env.DB.batch([...assignmentStatements(env, id, plan), env.DB.prepare(
    "INSERT INTO agent_tokens (id, name, token_hash, scope, created_at, grants, expires_at, policy) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
  )
    .bind(id, name, tokenHash, scope, nowSec(), JSON.stringify(grants), expiresAt, policy && JSON.stringify(policy))
  ]));
  const assignment = plan.websites.length > 1 ? { version: 1, websites: plan.websites } : undefined;
  return { token, record: { id, name, ...permission, assignment, expires_at: expiresAt } };
});

export const authenticateAgentToken = operation(function* (env: Env, raw: string): Steps<AgentToken | null> {
  if (!raw.startsWith("ew_")) return null;
  return yield* lookupToken(env, "token_hash", yield* sha256Hex(raw));
});

export function tokenStillActive(env: Env, tokenId: string): Program<AgentToken | null> {
  return lookupToken(env, "id", tokenId);
}

const lookupToken = operation(function* (env: Env, column: "id" | "token_hash", value: string): Steps<AgentToken | null> {
  const row = yield* database(() => env.DB.prepare(
    `SELECT id, name, scope, grants, policy FROM agent_tokens WHERE ${column} = ?1 AND (expires_at IS NULL OR expires_at > ?2)`,
  ).bind(value, nowSec()).first<{ id: string; name: string; scope: string; grants: string | null; policy: string | null }>());
  if (!row) return null;
  try {
    const permission = row.policy !== null ? restricted(JSON.parse(row.policy)) : {
      scope: row.scope === "write" ? "write" as const : "read" as const, grants: JSON.parse(row.grants ?? "null"),
    };
    return permission && { id: row.id, name: row.name, ...permission };
  } catch { return null; }
});

export const listAgentTokens = operation(function* (env: Env): Steps<Record<string, unknown>[]> {
  const res = yield* database(() => env.DB.prepare(
    "SELECT id, name, scope, grants, policy, created_at, last_used_at, expires_at FROM agent_tokens ORDER BY created_at DESC",
  ).all<Record<string, unknown>>());
  const changes = yield* assignments(env, res.results.map(row => String(row.id)));
  return res.results.map(({ policy, ...row }) => {
    const grants = typeof row.grants === "string" ? JSON.parse(row.grants) : null;
    const settings = typeof policy === "string" ? restricted(JSON.parse(policy)) : { mode: "direct" };
    return { ...row, grants, ...settings, assignment: changes.get(String(row.id)) };
  });
});

export const revokeAgentToken = operation(function* (env: Env, id: string): Steps<void> {
  yield* database(() => env.DB.prepare("DELETE FROM agent_tokens WHERE id = ?1").bind(id).run());
});

export function trackCall(
  ctx: Pick<ExecutionContext, "waitUntil">,
  env: Env,
  tool: string,
  startedAt: number,
  error: string | null,
  tokenId: string,
) {
  return background(ctx, database(() => env.DB.prepare(
      "INSERT INTO mcp_calls (tool_name, started_at, duration_ms, success, error, token_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )
      .bind(tool, Math.floor(startedAt / 1000), Date.now() - startedAt, error ? 0 : 1, error?.split(" Expected external_id=")[0] ?? null, tokenId)
      .run()));
}

export function audit(
  ctx: Pick<ExecutionContext, "waitUntil">,
  env: Env,
  actor: string,
  action: string,
  detail: string,
) {
  return background(ctx, database(() => env.DB.prepare("INSERT INTO audit_log (ts, actor, action, detail) VALUES (?1, ?2, ?3, ?4)")
      .bind(nowSec(), actor, action, detail.slice(0, 500))
      .run()));
}

export function touchToken(
  ctx: Pick<ExecutionContext, "waitUntil">,
  env: Env,
  tokenId: string,
) {
  return background(ctx, database(() => env.DB.prepare("UPDATE agent_tokens SET last_used_at = ?1 WHERE id = ?2")
      .bind(nowSec(), tokenId)
      .run()));
}
