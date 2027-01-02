import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { HttpStatusError } from "../effects/http";
import * as Cause from "effect/Cause";
import { planBingUrls } from "../packs/bing";
import { operation, database, fail, withReceipt, type Program } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, textField } from "../sites/validate";
import { isRecord, nowSec, OpError } from "../util";
import { checkActor, connection } from "./connections";
import type { Action, Target } from "./model";
import { getAction, readAction } from "./store";
import { checkChange, digest, providerInputs, target } from "./validate";

const review = operation(function* (ctx: ToolCtx, args: Args) {
  if (!ctx.administrator) return yield* fail("Review actions from the dashboard.");
  const site = yield* getSite(ctx, args);
  const row = yield* readAction(ctx, site, args);
  if (row.action.digest !== args.digest) return yield* fail("Reopen the proposal and review its current details.");
  return { ...row, site };
});

function confirm(args: Args, site: Site) {
  if (args.confirm !== new URL(site.site_url).hostname) throw new OpError("Confirm the exact website hostname.");
  const fields = ["id", "site_url", "digest", "confirm", "note", "result"];
  if (Object.keys(args).some(k => !fields.includes(k))) throw new OpError("The proposal cannot be changed during approval.");
}

const reserve = operation(function* (ctx: ToolCtx, action: Action, note: string) {
  const row = yield* database(() => ctx.env.DB.prepare(
    `UPDATE site_actions SET status='sending',updated_at=?1,decision=?2
     WHERE site_url=?3 AND id=?4 AND digest=?5 AND status='pending' AND expires_at>?1
       AND EXISTS (SELECT 1 FROM sites WHERE site_url=?3 AND revision=?6)
       AND (substr(actor,1,4)!='tok_' OR EXISTS (SELECT 1 FROM agent_tokens WHERE id=site_actions.actor AND (expires_at IS NULL OR expires_at>?1)))
     RETURNING id`,
  ).bind(nowSec(), note, action.site_url, action.id, action.digest, action.site_revision).first());
  if (!row) return yield* fail("The action is no longer pending or the site or token changed. Check its history before proceeding.");
  return action.id;
});

function deliveryReceipt(outcome: Exit.Exit<unknown, unknown>) {
  if (Exit.isSuccess(outcome)) {
    const value = outcome.value;
    if (isRecord(value) && typeof value.quota_consumed === "number" && isRecord(value.quota_before))
      return { status: "succeeded", receipt: "Bing accepted " + value.quota_consumed + " URL(s). Quota before submission was " +
        value.quota_before.daily + " daily and " + value.quota_before.monthly + " monthly. Indexing is unconfirmed." };
    const received = isRecord(outcome.value) && outcome.value.status === 202;
    const receipt = received ? "HTTP 202 received. IndexNow key verification is pending." :
      "Provider accepted the submission. Indexing is unconfirmed.";
    return { status: "succeeded", receipt };
  }
  const error = Cause.squash(outcome.cause);
  const code = error instanceof HttpStatusError ? "HTTP " + error.status + ". " : "";
  return { status: "uncertain", receipt: code +
    "Delivery could not be confirmed. Check the provider before resolving. No automatic retry." };
}

export const sendAction = operation(function* (ctx: ToolCtx, args: Args) {
  const { action, actor, site, credential_hash } = yield* review(ctx, args);
  confirm(args, site);
  if (action.status !== "pending" || action.site_revision !== site.revision) return yield* fail("Reopen the queue. This proposal is no longer current.");
  const p = target(site, { operation: action.operation, urls: action.urls });
  yield* checkChange(ctx, action);
  yield* checkActor(ctx, actor, p);
  const service = yield* connection(ctx.env, p);
  const expected = yield* digest({ ...action, ...p }, actor, service.version);
  if (expected !== action.digest || service.version !== credential_hash)
    return yield* fail("The connection or payload changed. Reject this request and prepare a new proposal.");
  yield* deliver(ctx, p, service, reserve(ctx, action, textField(args.note, "Approval note", 500)));
  return yield* getAction(ctx, args);
});

type Connection = Effect.Success<ReturnType<typeof connection>>;

export const deliver = operation(function* (ctx: ToolCtx, p: Target, service: Connection, claim: Program<string | null>) {
  const inputs = providerInputs(p);
  const send = p.operation === "bing_submit_urls" ? yield* planBingUrls(service.bindings, inputs) :
    () => service.tool.handler({ env: service.bindings, tokenId: "dashboard", scope: "write" }, inputs);
  return yield* withReceipt(
    claim,
    send,
    (id, outcome) => {
      const { status, receipt } = deliveryReceipt(outcome);
      return Effect.flatMap(database(() => ctx.env.DB.prepare(
        "UPDATE site_actions SET status=?1,receipt=?2,updated_at=?3 WHERE id=?4 AND status='sending' RETURNING id",
      ).bind(status, receipt, nowSec(), id).first<{ id: string }>()),
      row => row ? Effect.succeed(row.id) : fail("Could not save the receipt. Check the action history before retrying."));
    },
  );
});

export const rejectAction = operation(function* (ctx: ToolCtx, args: Args) {
  const { action } = yield* review(ctx, args);
  const row = yield* database(() => ctx.env.DB.prepare(
    `UPDATE site_actions SET status='rejected',updated_at=?1,decision=?2
     WHERE id=?3 AND status='pending' AND expires_at>?1 RETURNING id`,
  ).bind(nowSec(), textField(args.note, "Reason", 500, true), action.id).first());
  if (!row) return yield* fail("Only a pending action can be rejected.");
  return yield* getAction(ctx, args);
});

export const resolveAction = operation(function* (ctx: ToolCtx, args: Args) {
  const { action, site } = yield* review(ctx, args);
  confirm(args, site);
  const state = choice(args.result, ["confirmed", "dismissed"] as const);
  const row = yield* database(() => ctx.env.DB.prepare(
    `UPDATE site_actions SET status=?1,updated_at=?2,decision=?3
     WHERE id=?4 AND (status='uncertain' OR (status='sending' AND updated_at<=?2-600)) RETURNING id`,
  ).bind(state, nowSec(), textField(args.note, "Provider check", 500, true), action.id).first());
  if (!row) return yield* fail("Only uncertain actions can be reconciled.");
  return yield* getAction(ctx, args);
});
