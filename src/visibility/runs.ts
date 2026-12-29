import * as Effect from "effect/Effect";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import { operation, program, database, fail, withReceipt } from "../effects/program";
import type { ToolCtx } from "../registry";
import { getSite, type Args } from "../sites/store";
import { textField } from "../sites/validate";
import { nowSec } from "../util";
import { saveAnswers } from "./answers";
import { askEngine, EngineFailure } from "./engines";
import type { Engine } from "./model";
import { midnight } from "./permissions";
import { getPrompt } from "./prompts";

interface Permit {
  engine: Engine;
  model: string;
  secret: string;
  prompt_id: string;
  config_id: string;
}

const permitFor = operation(function* (ctx: ToolCtx, site: string, approval: string) {
  const row = yield* database(() => ctx.env.DB.prepare(
    `SELECT a.engine,a.model,a.prompt_id,a.config_id,e.secret FROM visibility_approvals a
     JOIN visibility_engines e ON a.site_url=e.site_url AND a.config_id=e.config_id
     WHERE a.site_url=?1 AND a.id=?2 AND (a.allow_agents=1 OR ?3='dashboard')`,
  ).bind(site, approval, ctx.tokenId).first<Permit>());
  if (!row) return yield* fail("Choose an available approval for this site.");
  return row;
});

// Reserve both budgets atomically before sending. Uncertain outcomes still count.
const reserve = operation(function* (ctx: ToolCtx, site: string, approval: string, request: string, config: string) {
  const now = nowSec();
  return yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO visibility_runs (id,site_url,approval_id,engine,request_id,actor,started_at,status)
     SELECT ?1,a.site_url,a.id,a.engine,?4,?5,?6,'reserved' FROM visibility_approvals a
     JOIN visibility_engines e ON a.site_url=e.site_url AND a.config_id=e.config_id
     JOIN visibility_prompts p ON p.site_url=a.site_url AND p.id=a.prompt_id
     WHERE a.site_url=?2 AND a.id=?3 AND a.config_id=?7 AND p.active=1 AND a.expires_at>?6
       AND a.revoked_at IS NULL AND (a.allow_agents=1 OR ?5='dashboard')
       AND (SELECT count(*) FROM visibility_runs WHERE approval_id=a.id) < a.max_runs
       AND NOT EXISTS (SELECT 1 FROM visibility_runs WHERE approval_id=a.id AND started_at>?6-a.interval_hours*3600)
       AND (SELECT count(*) FROM visibility_runs WHERE site_url=a.site_url AND engine=a.engine AND started_at>=?8) < e.daily_cap
     ON CONFLICT(site_url,request_id) DO NOTHING RETURNING id`,
  ).bind(crypto.randomUUID(), site, approval, request, ctx.tokenId, now, config, midnight(now)).first<{ id: string }>());
});

const fields = "id,status,started_at,finished_at,detail,answer_id";

function prior(ctx: ToolCtx, site: string, approval: string, request: string) {
  return database(() => ctx.env.DB.prepare(
    "SELECT " + fields + " FROM visibility_runs WHERE site_url=?1 AND approval_id=?2 AND request_id=?3 AND actor=?4",
  ).bind(site, approval, request, ctx.tokenId).first());
}

function finish(ctx: ToolCtx, id: string, answer: string | null, detail: string | null) {
  return database(() => ctx.env.DB.prepare(
    "UPDATE visibility_runs SET finished_at=?2,status=?3,answer_id=?4,detail=?5 WHERE id=?1 RETURNING " + fields,
  ).bind(id, nowSec(), answer ? "success" : "failed", answer, detail).first());
}

export const runApproved = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const approval = textField(args.approval_id, "Approval ID", 80, true);
  const request = textField(args.request_id, "Unique request ID", 128, true);
  const permit = yield* permitFor(ctx, site.site_url, approval);
  const prompt = yield* getPrompt(ctx, site.site_url, permit.prompt_id);
  const { engine, model } = permit;
  const result = yield* withReceipt(
    reserve(ctx, site.site_url, approval, request, permit.config_id),
    () => askEngine(ctx.env, engine, model, permit.secret, prompt),
    (claim, outcome) => program(function* () {
      const uncertain = "No complete answer could be saved. This attempt counts toward the limit and may have been billed.";
      if (Exit.isFailure(outcome)) {
        const error = Cause.squash(outcome.cause);
        return yield* finish(ctx, claim.id, null, error instanceof EngineFailure ? error.message : uncertain);
      }
      const saved = yield* Effect.exit(saveAnswers(ctx, site, [
        { ...outcome.value, engine, model, prompt_id: prompt.id, external_id: "run/" + claim.id },
      ], "api"));
      const answer = Exit.isSuccess(saved) && saved.value.ids[0];
      return yield* finish(ctx, claim.id, answer || null, answer ? null : uncertain);
    }),
  );
  if (result) return result;
  const existing = yield* prior(ctx, site.site_url, approval, request);
  if (existing) return { ...existing, duplicate: true };
  return yield* fail("Run unavailable. Check approval, limits, interval, prompt status and request ID.");
});
