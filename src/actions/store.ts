import { operation, database, fail, type Steps } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, integer, textField } from "../sites/validate";
import { nowSec } from "../util";
import { STATES, type Action, type ActionStatus, type Queue, type Summary } from "./model";

interface ActionRow extends Omit<Action, "own" | "urls"> {
  urls: string;
  actor: string;
  credential_hash: string;
  target_hash: string;
}

function currentStatus(status: ActionStatus, expires: number, updated: number): ActionStatus {
  if (status === "pending" && expires <= nowSec()) return "expired";
  if (status === "sending" && updated <= nowSec() - 600) return "uncertain";
  return status;
}

function visible(ctx: ToolCtx, site: Site) {
  return ctx.administrator ? null : JSON.stringify(site.properties);
}

export const readAction = operation(function* (ctx: ToolCtx, site: Site, args: Args) {
  const id = textField(args.id, "Action ID", 80, true);
  const row = yield* database(() => ctx.env.DB.prepare(
    `SELECT * FROM site_actions WHERE site_url=?1 AND id=?2 AND
     (?3 IS NULL OR property=json_extract(?3, '$.' || provider))`,
  ).bind(site.site_url, id, visible(ctx, site)).first<ActionRow>());
  if (!row) return yield* fail("Action unavailable. Check the site and property grants.");
  const { actor, credential_hash, target_hash, urls, status, ...fields } = row;
  const action: Action = {
    ...fields, urls: JSON.parse(urls), status: currentStatus(status, row.expires_at, row.updated_at), own: actor === ctx.tokenId,
  };
  return { action, actor, credential_hash, target_hash };
});

export const getAction = operation(function* (ctx: ToolCtx, args: Args) {
  return (yield* readAction(ctx, yield* getSite(ctx, args), args)).action;
});

export const listActions = operation(function* (ctx: ToolCtx, args: Args): Steps<Queue> {
  const site = yield* getSite(ctx, args);
  const status = args.status ? choice(args.status, STATES) : null;
  const limit = integer(args.limit ?? 15, 1, 50, "Limit");
  const offset = integer(args.offset ?? 0, 0, 1e6, "Offset");
  const now = nowSec();
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT * FROM (SELECT id,site_url,site_revision,provider,property,operation,requested_by,created_at,updated_at,
       expires_at,digest,external_id,change_id,decision,receipt,json_array_length(urls) AS count,
       json_extract(urls,'$[0]') AS first_url,actor=?1 AS own,
       CASE WHEN status='pending' AND expires_at<=?2 THEN 'expired'
            WHEN status='sending' AND updated_at<=?2-600 THEN 'uncertain' ELSE status END AS status
     FROM site_actions WHERE site_url=?3 AND (?4 IS NULL OR property=json_extract(?4,'$.' || provider)))
     WHERE (?5 IS NULL OR status=?5) ORDER BY created_at DESC,id LIMIT ?6 OFFSET ?7`,
  ).bind(ctx.tokenId, now, site.site_url, visible(ctx, site), status, limit + 1, offset).all<Summary>());
  const actions = results.slice(0, limit).map(row => ({ ...row, own: !!row.own }));
  return { actions, now, next: results.length > limit ? offset + limit : null };
});

export const withdrawAction = operation(function* (ctx: ToolCtx, args: Args) {
  const action = yield* getAction(ctx, args);
  const row = yield* database(() => ctx.env.DB.prepare(
    `UPDATE site_actions SET status='withdrawn',updated_at=?1,decision='Withdrawn by the proposer.'
     WHERE id=?2 AND site_url=?3 AND actor=?4 AND status='pending' AND expires_at>?1 RETURNING id`,
  ).bind(nowSec(), action.id, action.site_url, ctx.tokenId).first());
  if (!row) return yield* fail("Only the proposer can withdraw a pending action.");
  return yield* getAction(ctx, args);
});
