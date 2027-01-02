import { database, operation } from "./effects/program";
import { background } from "./effects/worker";
import type { Env } from "./registry";
import { textField } from "./sites/validate";

export function connectionCode(actor: string) {
  return /^oauth:[a-zA-Z0-9_-]{43}$/.test(actor) ? actor.slice(6, 16) : undefined;
}

export function connectionLabel(value: unknown) {
  return textField(value, "Connection label", 80).replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, "").trim();
}

// A session handshake isn't a tool call. Refreshing an access token updates neither.
export function sessionStarted(ctx: ExecutionContext, env: Env, actor: string) {
  return background(ctx, database(() => env.DB.prepare(
    "INSERT INTO oauth_activity(actor,connected_at) VALUES (?1,unixepoch()) ON CONFLICT(actor) DO UPDATE SET connected_at=unixepoch()"
  ).bind(actor).run()));
}

export function workspaceLabel(env: Env, actor: string, label: string) {
  return env.DB.prepare(
    "INSERT INTO oauth_activity(actor,label) VALUES (?1,?2) ON CONFLICT(actor) DO UPDATE SET label=excluded.label"
  ).bind(actor, label);
}

type Usage = { actor: string; connected_at: number | null; label: string | null;
  started_at: number | null; tool_name: string | null; success: number | null };

export const recentActivity = operation(function* (env: Env, actors: string[]) {
  const { results } = yield* database(() => env.DB.prepare(`
    SELECT a.value AS actor, s.connected_at, s.label, c.started_at, c.tool_name, c.success
    FROM json_each(?1) a
    LEFT JOIN oauth_activity s ON s.actor = a.value
    LEFT JOIN mcp_calls c ON c.id = (
      SELECT id FROM mcp_calls WHERE token_id = a.value ORDER BY started_at DESC, id DESC LIMIT 1
    )`).bind(JSON.stringify(actors.filter(Boolean))).all<Usage>());
  return new Map(results.map(row => [row.actor, {
    connectionCode: connectionCode(row.actor), label: row.label || undefined,
    lastConnectedAt: row.connected_at, lastUsedAt: row.started_at, lastTool: row.tool_name,
    lastSuccess: row.success === null ? null : row.success === 1,
  }]));
});
