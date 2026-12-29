import { operation, database, fail } from "../effects/program";
import type { ToolCtx } from "../registry";
import { getSite, type Args } from "../sites/store";
import { nowSec } from "../util";
import { connection } from "./connections";
import type { Proposal } from "./model";
import { getAction } from "./store";
import { checkChange, digest, proposal, targetHash } from "./validate";

const insert = operation(function* (ctx: ToolCtx, p: Proposal, version: string, signature: string) {
  const target = yield* targetHash(p);
  const now = nowSec();
  const name = ctx.administrator ? "Dashboard" : (ctx.agentName || "Agent").replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, "").slice(0, 100);
  const db = ctx.env.DB;
  const expire = db.prepare(
    "UPDATE site_actions SET status='expired',updated_at=?1 WHERE site_url=?2 AND status='pending' AND expires_at<=?1",
  ).bind(now, p.site_url);
  const statement = db.prepare(
    `INSERT INTO site_actions(id,site_url,site_revision,provider,property,operation,urls,reason,change_id,actor,requested_by,external_id,
       target_hash,credential_hash,digest,created_at,updated_at,expires_at)
     SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?16,?16+86400
     WHERE EXISTS (SELECT 1 FROM sites WHERE site_url=?2 AND revision=?3)
       AND NOT EXISTS (SELECT 1 FROM site_actions WHERE site_url=?2 AND target_hash=?13 AND status IN ('succeeded','confirmed') AND updated_at>?16-86400)
       AND (SELECT count(*) FROM site_actions WHERE site_url=?2 AND status='pending')<100
       AND (substr(?10,1,4)!='tok_' OR EXISTS (SELECT 1 FROM agent_tokens WHERE id=?10 AND (expires_at IS NULL OR expires_at>?16)))
     ON CONFLICT DO NOTHING RETURNING id`,
  ).bind(crypto.randomUUID(), p.site_url, p.site_revision, p.provider, p.property, p.operation, JSON.stringify(p.urls), p.reason,
    p.change_id, ctx.tokenId, name, p.external_id, target, version, signature, now);
  const [, result] = yield* database(() => db.batch<{ id: string }>([expire, statement]));
  return result?.results[0]?.id;
});

const existing = operation(function* (ctx: ToolCtx, p: Proposal, signature: string) {
  const row = yield* database(() => ctx.env.DB.prepare(
    "SELECT id,digest FROM site_actions WHERE site_url=?1 AND external_id=?2",
  ).bind(p.site_url, p.external_id).first<{ id: string; digest: string }>());
  if (!row) return yield* fail("Check the queue for a duplicate, an uncertain result or a submission in the last 24 hours. Refresh the site and keep fewer than 100 pending actions.");
  if (row.digest !== signature) return yield* fail("This external ID belongs to another request or an earlier configuration.");
  return row.id;
});

export const proposeAction = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const p = proposal(site, args);
  yield* checkChange(ctx, p);
  const { version } = yield* connection(ctx.env, p);
  const signature = yield* digest(p, ctx.tokenId, version);
  const created = yield* insert(ctx, p, version, signature);
  const id = created ?? (yield* existing(ctx, p, signature));
  const action = yield* getAction(ctx, { site_url: p.site_url, id });
  return { action, created: !!created, review_path: "/sites/" + new URL(site.site_url).hostname + "/actions/" + id };
});
