import * as Effect from "effect/Effect";
import { operation, database, sha256Hex, fail } from "../effects/program";
import type { ToolCtx } from "../registry";
import { siteBriefs } from "../signals/brief";
import { SOURCES, type Opportunity, type Source } from "../signals/model";
import { exactProperty, permitted } from "../signals/store";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, integer, sitePage, textField } from "../sites/validate";
import { nowSec, OpError } from "../util";
import { getTask } from "./read";

export function actorName(ctx: ToolCtx) {
  if (ctx.administrator) return "Website owner";
  const label = (ctx.agentName || "Agent").replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, "").trim().slice(0, 90);
  return "Agent · " + (label || "Unnamed");
}

function externalId(value: unknown) {
  const key = textField(value, "External ID", 128, true);
  if (!/^[a-zA-Z0-9._:/@+-]+$/.test(key)) throw new OpError("Use a stable external ID without spaces.");
  return key;
}

const linkedFinding = operation(function* (ctx: ToolCtx, site: Site, id: string) {
  if (!id) return;
  const [brief] = yield* siteBriefs(ctx, [site]);
  const finding = brief?.opportunities.find(item => item.id === id);
  if (!finding) return yield* fail("Choose an open finding from the current brief.");
  return finding;
});

function prompt(args: Args, finding?: Opportunity) {
  const title = textField(args.title ?? finding?.title?.slice(0,180), "Task title", 180, true);
  const request = textField(args.request ?? finding?.action?.slice(0,1200), "Requested work", 1200, true);
  const acceptance = textField(args.acceptance, "Acceptance criteria", 800, true);
  const priority = integer(args.priority ?? finding?.priority ?? 50, 1, 100, "Priority");
  if (/[\u202a-\u202e\u2066-\u2069]/.test(title + request + acceptance))
    throw new OpError("Remove directional formatting from the task.");
  return { title, request, acceptance, priority };
}

function page(value: unknown, site: string, finding?: Opportunity) {
  const supplied = textField(value, "URL", 900);
  const linked = finding?.url;
  const fallback = linked && linked.length <= 900 && linked.startsWith(site) && !/[?#]/.test(linked) ? linked : "";
  const raw = supplied || fallback;
  if (!raw) return "";
  if (sitePage(raw, site) !== raw || /[?#]/.test(raw)) throw new OpError("Choose an exact public site URL without a query or fragment.");
  if (fallback && fallback !== raw) throw new OpError("Use the page on the linked finding.");
  return raw;
}

const build = operation(function* (ctx: ToolCtx, args: Args, site: Site) {
  const finding_id = textField(args.finding_id, "Finding ID", 40);
  const finding = yield* linkedFinding(ctx, site, finding_id);
  if (finding && args.source && args.source !== finding.source) return yield* fail("The task must use the finding’s source.");
  const source = finding?.source ?? (args.source ? choice(args.source, Object.keys(SOURCES) as Source[]) : "");
  const property = source ? exactProperty(permitted(ctx, site), source) : "";
  const url = page(args.url, site.site_url, finding);
  return { ...prompt(args, finding), url, finding_id, source, property };
});

const insert = operation(function* (ctx: ToolCtx, site: Site, key: string, digest: string, p: Effect.Success<ReturnType<typeof build>>) {
  const name = actorName(ctx);
  const row = yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO site_tasks(id,site_url,external_id,digest,title,request,acceptance,priority,url,finding_id,source,property,
       origin,created_by,created_at,actor,actor_name,updated_at)
     SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?14,?15
      WHERE EXISTS (SELECT 1 FROM sites WHERE site_url=?2 AND revision=?17)
       AND (SELECT count(*) FROM site_tasks WHERE site_url=?2 AND state NOT IN ('done','cancelled'))<200
      ON CONFLICT DO NOTHING RETURNING id`,
  ).bind(crypto.randomUUID(), site.site_url, key, digest, p.title, p.request, p.acceptance, p.priority, p.url, p.finding_id,
    p.source, p.property, ctx.administrator ? "owner" : "agent", name, nowSec(), ctx.tokenId, site.revision).first<{ id: string }>());
  return row?.id;
});

const existing = operation(function* (ctx: ToolCtx, site: string, key: string, signature: string) {
  const row = yield* database(() => ctx.env.DB.prepare("SELECT id,digest FROM site_tasks WHERE site_url=?1 AND external_id=?2")
    .bind(site, key).first<{ id: string; digest: string }>());
  if (row && row.digest !== signature) return yield* fail("That external ID already belongs to a different task.");
  return row?.id;
});

export const createTask = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const key = externalId(args.external_id);
  const signature = yield* sha256Hex(JSON.stringify([ctx.tokenId, site.site_url, key, args.title, args.request, args.acceptance,
    args.priority, args.url, args.finding_id, args.source]));
  const find = () => existing(ctx, site.site_url, key, signature);
  const replay = yield* find();
  const created = replay ? undefined : yield* insert(ctx, site, key, signature, yield* build(ctx, args, site));
  const id = replay ?? created ?? (yield* find());
  if (!id) return yield* fail("Check for an active task on this finding, reload the site and keep fewer than 200 active tasks.");
  return { created: !!created, task: yield* getTask(ctx, { site_url: site.site_url, id }) };
});
