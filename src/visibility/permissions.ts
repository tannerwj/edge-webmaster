import { operation, database, fail } from "../effects/program";
import { sealSecret } from "../creds";
import type { ToolCtx } from "../registry";
import { siteTool } from "../sites/definition";
import { getSite, type Args } from "../sites/store";
import { choice, integer, textField } from "../sites/validate";
import { nowSec } from "../util";
import { ENGINES, type Approval, type EngineConfig, type Run } from "./model";

const configureEngine = operation(function* (ctx: ToolCtx, args: Args) {
  const { site_url } = yield* getSite(ctx, args);
  const engine = choice(args.engine, ENGINES);
  const model = textField(args.model, "Model", 100, true);
  const cap = integer(args.daily_cap, 1, 100, "Daily limit");
  const key = textField(args.key, "API key", 4096, true);
  if (!/^[\x21-\x7e]+$/.test(key)) return yield* fail("Use an API key without spaces or line breaks.");
  if (!/^[a-zA-Z0-9._:/-]+$/.test(model)) return yield* fail("Check the provider's model ID.");
  const secret = yield* sealSecret(ctx.env, key);
  const current = textField(args.config_id, "Connection ID", 80);
  const result = yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO visibility_engines(site_url,engine,model,config_id,daily_cap,secret,updated_at)
     SELECT ?1,?2,?3,?4,?5,?6,?7 WHERE ?8='' OR EXISTS
       (SELECT 1 FROM visibility_engines WHERE site_url=?1 AND engine=?2 AND config_id=?8)
     ON CONFLICT(site_url,engine) DO UPDATE SET model=excluded.model,config_id=excluded.config_id,
       daily_cap=excluded.daily_cap,secret=excluded.secret,updated_at=excluded.updated_at
       WHERE visibility_engines.config_id=?8 RETURNING config_id,engine,model,daily_cap`,
  ).bind(site_url, engine, model, crypto.randomUUID(), cap, secret, nowSec(), current).first());
  if (!result) return yield* fail("This connection changed. Reload and try again.");
  return result;
});

const disconnectEngine = operation(function* (ctx: ToolCtx, args: Args) {
  const { site_url } = yield* getSite(ctx, args);
  const result = yield* database(() => ctx.env.DB.prepare(
    "DELETE FROM visibility_engines WHERE site_url=?1 AND config_id=?2 RETURNING engine",
  ).bind(site_url, textField(args.config_id, "Connection ID", 80, true)).first());
  if (!result) return yield* fail("Choose an active engine for this site.");
  return result;
});

const approveRuns = operation(function* (ctx: ToolCtx, args: Args) {
  const { site_url } = yield* getSite(ctx, args);
  const now = nowSec();
  const runs = integer(args.max_runs, 1, 30, "Maximum attempts");
  const interval = integer(args.interval_hours ?? 24, 0, 168, "Hours between attempts");
  const expires = now + integer(args.expires_in_days, 1, 90, "Days until expiration") * 86400;
  const promptId = textField(args.prompt_id, "Prompt ID", 80, true);
  const configId = textField(args.config_id, "Connection ID", 80, true);
  if (args.confirm_cost !== true) return yield* fail("Confirm possible provider charges.");
  const row = yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO visibility_approvals
     (id,site_url,prompt_id,engine,model,config_id,max_runs,interval_hours,allow_agents,created_at,expires_at)
     SELECT ?1,e.site_url,p.id,e.engine,e.model,e.config_id,?5,?6,?7,?8,?9
     FROM visibility_engines e JOIN visibility_prompts p ON e.site_url=p.site_url
     WHERE e.site_url=?2 AND p.id=?3 AND e.config_id=?4 AND p.active=1 RETURNING id,expires_at`,
  ).bind(crypto.randomUUID(), site_url, promptId, configId, runs, interval, args.allow_agents === true ? 1 : 0, now, expires).first());
  if (!row) return yield* fail("Choose a current engine and an active prompt for this site.");
  return row;
});

const revokeRuns = operation(function* (ctx: ToolCtx, args: Args) {
  const { site_url } = yield* getSite(ctx, args);
  const row = yield* database(() => ctx.env.DB.prepare(
    "UPDATE visibility_approvals SET revoked_at=?3 WHERE site_url=?1 AND id=?2 AND revoked_at IS NULL RETURNING id",
  ).bind(site_url, textField(args.approval_id, "Approval ID", 80, true), nowSec()).first());
  if (!row) return yield* fail("This approval is missing or already revoked.");
  return row;
});

export const engineAdministration = [
  siteTool("configure_engine", "Store an encrypted site API key.", configureEngine, {}, [], true),
  siteTool("disconnect_engine", "Remove an engine and invalidate existing permissions.", disconnectEngine, {}, [], true),
  siteTool("approve_runs", "Permit specific paid questions.", approveRuns, {}, [], true),
  siteTool("revoke_runs", "Revoke an approval.", revokeRuns, {}, [], true),
];

export function midnight(time: number) {
  return time - time % 86400;
}

interface ApprovalRow extends Omit<Approval, "available_at"> { active: number }

function availability({ active, ...a }: ApprovalRow, engines: EngineConfig[], now: number) {
  const engine = engines.find(e => e.engine === a.engine);
  const capTime = engine && engine.used_today >= engine.daily_cap ? midnight(now) + 86400 : 0;
  const next = Math.max(a.last_at ? a.last_at + a.interval_hours * 3600 : a.created_at, capTime);
  return { ...a, available_at: active && !a.revoked_at && a.attempts < a.max_runs && next < a.expires_at ? next : null };
}

export const listApprovals = operation(function* (ctx: ToolCtx, args: Args) {
  const { site_url } = yield* getSite(ctx, args);
  const dashboard = ctx.tokenId === "dashboard" ? 1 : 0;
  const now = nowSec();
  const offset = integer(args.offset ?? 0, 0, 1000000, "Offset");
  const { results: engines } = yield* database(() => ctx.env.DB.prepare(
    `SELECT e.engine,e.model,e.daily_cap,e.config_id,e.updated_at,
       (SELECT count(*) FROM visibility_runs r WHERE r.site_url=e.site_url AND r.engine=e.engine AND r.started_at>=?2) AS used_today
     FROM visibility_engines e WHERE e.site_url=?1 ORDER BY e.engine`,
  ).bind(site_url, midnight(now)).all<EngineConfig>());
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT a.id,a.prompt_id,p.question,p.market,p.language,a.engine,a.model,a.max_runs,a.interval_hours,
       a.allow_agents,a.created_at,a.expires_at,a.revoked_at,p.active,count(r.id) AS attempts,max(r.started_at) AS last_at
     FROM visibility_approvals a JOIN visibility_prompts p ON a.site_url=p.site_url AND a.prompt_id=p.id
     JOIN visibility_engines e ON e.site_url=a.site_url AND e.config_id=a.config_id
     LEFT JOIN visibility_runs r ON r.approval_id=a.id
     WHERE a.site_url=?1 AND (a.allow_agents=1 OR ?2=1) AND a.revoked_at IS NULL AND a.expires_at>?3
     GROUP BY a.id HAVING count(r.id)<a.max_runs ORDER BY a.created_at DESC,a.id LIMIT 21 OFFSET ?4`,
  ).bind(site_url, dashboard, now, offset).all<ApprovalRow>());
  const { results: runs } = yield* database(() => ctx.env.DB.prepare(
    `SELECT r.id,r.approval_id,r.engine,a.model,p.question,r.started_at,r.finished_at,r.status,r.answer_id,r.detail,
       CASE WHEN r.actor='dashboard' THEN 'Dashboard' ELSE 'Agent' END AS origin
     FROM visibility_runs r JOIN visibility_approvals a ON r.approval_id=a.id
     JOIN visibility_prompts p ON a.site_url=p.site_url AND a.prompt_id=p.id
     WHERE r.site_url=?1 AND (a.allow_agents=1 OR ?2=1) ORDER BY r.started_at DESC,r.id LIMIT 10`,
  ).bind(site_url, dashboard).all<Run>());
  return { engines, approvals: results.slice(0, 20).map(row => availability(row, engines, now)),
    next: results.length > 20 ? offset + 20 : null, runs, now };
});
