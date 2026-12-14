import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, textField } from "../sites/validate";
import { isRecord, nowSec, OpError } from "../util";
import { checkActor, connection } from "./connections";
import type { Action, Target } from "./model";
import { getAction, readAction } from "./store";
import { checkChange, digest, providerInputs, target } from "./validate";

async function review(ctx: ToolCtx, args: Args) {
  if (!ctx.administrator) throw new OpError("Review actions from the dashboard.");
  const site = await getSite(ctx, args);
  const row = await readAction(ctx, site, args);
  if (row.action.digest !== args.digest) throw new OpError("Reopen the proposal and review its current details.");
  return { ...row, site };
}

function confirm(args: Args, site: Site) {
  if (args.confirm !== new URL(site.site_url).hostname) throw new OpError("Confirm the exact website hostname.");
  const fields = ["id", "site_url", "digest", "confirm", "note", "result"];
  if (Object.keys(args).some(k => !fields.includes(k))) throw new OpError("The proposal cannot be changed during approval.");
}

async function reserve(ctx: ToolCtx, action: Action, note: string) {
  const row = await ctx.env.DB.prepare(
    `UPDATE site_actions SET status='sending',updated_at=?1,decision=?2
     WHERE site_url=?3 AND id=?4 AND digest=?5 AND status='pending' AND expires_at>?1
       AND EXISTS (SELECT 1 FROM sites WHERE site_url=?3 AND revision=?6)
       AND (substr(actor,1,4)!='tok_' OR EXISTS (SELECT 1 FROM agent_tokens WHERE id=site_actions.actor AND (expires_at IS NULL OR expires_at>?1)))
     RETURNING id`,
  ).bind(nowSec(), note, action.site_url, action.id, action.digest, action.site_revision).first();
  if (!row) throw new OpError("The action is no longer pending or the site or token changed. Check its history before proceeding.");
}

async function perform(service: Awaited<ReturnType<typeof connection>>, p: Target) {
  try {
    const result = await service.tool.handler({ env: service.bindings, tokenId: "dashboard", scope: "write" }, providerInputs(p));
    const received = isRecord(result) && result.status === 202;
    const receipt = received ? "HTTP 202 received. IndexNow key verification is pending." :
      "Provider accepted the submission. Indexing is unconfirmed.";
    return { status: "succeeded", receipt };
  } catch (error) {
    const code = error instanceof OpError ? error.message.match(/(?:HTTP |API )(\d{3})/)?.[1] : undefined;
    return { status: "uncertain", receipt: (code ? "HTTP " + code + ". " : "") +
      "Delivery could not be confirmed. Check the provider before resolving. No automatic retry." };
  }
}

async function checkQuota(service: Awaited<ReturnType<typeof connection>>, p: Target) {
  if (p.operation !== "bing_submit_urls") return;
  const tool = service.service.tools.find(t => t.name === "bing_get_url_submission_quota")!;
  const data = await tool.handler({ env: service.bindings, tokenId: "dashboard", scope: "read" }, { site_url: p.property });
  if (!isRecord(data) || typeof data.DailyQuota !== "number" || typeof data.MonthlyQuota !== "number")
    throw new OpError("Bing did not confirm the remaining submission quota. Check the connection.");
  if (Math.min(data.DailyQuota, data.MonthlyQuota) < p.urls.length)
    throw new OpError("The request exceeds Bing's remaining submission quota. No URLs were sent.");
}

export async function sendAction(ctx: ToolCtx, args: Args) {
  const { action, actor, site, credential_hash } = await review(ctx, args);
  confirm(args, site);
  if (action.status !== "pending" || action.site_revision !== site.revision) throw new OpError("Reopen the queue. This proposal is no longer current.");
  const p = target(site, { operation: action.operation, urls: action.urls });
  await checkChange(ctx, action);
  await checkActor(ctx, actor, p);
  const service = await connection(ctx.env, p);
  const expected = await digest({ ...action, ...p }, actor, service.version);
  if (expected !== action.digest || service.version !== credential_hash)
    throw new OpError("The connection or payload changed. Reject this request and prepare a new proposal.");
  await checkQuota(service, p);
  await reserve(ctx, action, textField(args.note, "Approval note", 500));
  const { status, receipt } = await perform(service, p);
  const done = await ctx.env.DB.prepare(
    "UPDATE site_actions SET status=?1,receipt=?2,updated_at=?3 WHERE id=?4 AND status='sending' RETURNING id",
  ).bind(status, receipt, nowSec(), action.id).first();
  if (!done) throw new OpError("Check delivery at the provider. The receipt could not be saved.");
  return getAction(ctx, args);
}

export async function rejectAction(ctx: ToolCtx, args: Args) {
  const { action } = await review(ctx, args);
  const row = await ctx.env.DB.prepare(
    `UPDATE site_actions SET status='rejected',updated_at=?1,decision=?2
     WHERE id=?3 AND status='pending' AND expires_at>?1 RETURNING id`,
  ).bind(nowSec(), textField(args.note, "Reason", 500, true), action.id).first();
  if (!row) throw new OpError("Only a pending action can be rejected.");
  return getAction(ctx, args);
}

export async function resolveAction(ctx: ToolCtx, args: Args) {
  const { action, site } = await review(ctx, args);
  confirm(args, site);
  const state = choice(args.result, ["confirmed", "dismissed"] as const);
  const row = await ctx.env.DB.prepare(
    `UPDATE site_actions SET status=?1,updated_at=?2,decision=?3
     WHERE id=?4 AND (status='uncertain' OR (status='sending' AND updated_at<=?2-600)) RETURNING id`,
  ).bind(state, nowSec(), textField(args.note, "Provider check", 500, true), action.id).first();
  if (!row) throw new OpError("Only uncertain actions can be reconciled.");
  return getAction(ctx, args);
}
