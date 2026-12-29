import { operation, database, sha256Hex, fail } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, integer, textField } from "../sites/validate";
import { nowSec, OpError } from "../util";
import { canonicalSource, isOwned } from "../visibility/extract";
import { FINDINGS, RELATIONS, type SourceCheck } from "./model";

const columns = "id,fact,url,revision,checked_at,recorded_at,relation,publisher,finding,excerpt,note,origin";
export const latest = `NOT EXISTS(SELECT 1 FROM site_source_checks newer WHERE newer.site_url=c.site_url AND newer.fact=c.fact
  AND newer.url=c.url AND newer.revision>c.revision)`;

const key = (v: string) => v.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

export function sourceCheck(site: Site, args: Args) {
  const fact = choice(args.fact, site.profile.facts);
  const url = canonicalSource(textField(args.url, "Source URL", 2048, true));
  if (url.length > 2048) throw new OpError("Enter a shorter source URL.");
  const owned = isOwned(url, site.site_url);
  const relation = choice(args.relation ?? (owned ? "owned" : "unknown"), RELATIONS);
  if (owned && relation !== "owned") throw new OpError("Site URLs and their subdomains must be labeled as owned.");
  const finding = choice(args.finding, FINDINGS);
  const excerpt = textField(args.excerpt, "Short excerpt", 300, finding === "supports" || finding === "contradicts");
  const publisher = textField(args.publisher, "Publisher or organization", 150, relation === "independent") || new URL(url).hostname;
  const note = textField(args.note, "Note", 700);
  const checked = args.checked_at === undefined ? null : integer(args.checked_at, 1, nowSec() + 300, "Time checked");
  return { fact, url, publisher, relation, finding, excerpt, note, checked };
}

const save = operation(function* (ctx: ToolCtx, site: Site, fields: ReturnType<typeof sourceCheck>, args: Args) {
  const revision = integer(args.revision ?? 0, 0, 1e9, "Revision");
  const external = textField(args.external_id, "External ID", 180) || null;
  const at = nowSec();
  const origin = ctx.tokenId === "dashboard" ? "Dashboard" : "Agent";
  const digest = yield* sha256Hex(JSON.stringify([fields, revision, origin]));
  const excerptHash = yield* sha256Hex(key(fields.excerpt));
  const record = yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO site_source_checks(id,site_url,fact,url,revision,checked_at,recorded_at,relation,publisher,publisher_key,
       finding,excerpt,excerpt_key,note,origin,external_id,fingerprint)
     SELECT ?1,?2,?3,?4,?5+1,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17
     WHERE EXISTS(SELECT 1 FROM sites WHERE site_url=?2 AND revision=?18)
       AND (?5=0 OR EXISTS(SELECT 1 FROM site_source_checks WHERE site_url=?2 AND fact=?3 AND url=?4
         AND revision=?5 AND checked_at<=?6))
     ON CONFLICT DO NOTHING RETURNING ${columns}`,
  ).bind(crypto.randomUUID(), site.site_url, fields.fact, fields.url, revision, fields.checked ?? at, at,
    fields.relation, fields.publisher, key(fields.publisher), fields.finding, fields.excerpt, excerptHash,
    fields.note, origin, external, digest, site.revision).first<SourceCheck>());
  if (record) return { created: true, check: record };
  const prior = yield* database(() => ctx.env.DB.prepare(
    "SELECT " + columns + " FROM site_source_checks WHERE site_url=?1 AND external_id=?2 AND fingerprint=?3",
  ).bind(site.site_url, external, digest).first<SourceCheck>());
  if (!prior) return yield* fail("Check the latest revision, observation date and external ID. Reload the source before updating it.");
  return { created: false, check: prior };
});

export const recordSourceCheck = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  return yield* save(ctx, site, sourceCheck(site, args), args);
});

export const listSourceChecks = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const fact = choice(args.fact, site.profile.facts);
  const url = args.url ? canonicalSource(textField(args.url, "Source URL", 2048, true)) : "";
  const offset = integer(args.offset ?? 0, 0, 1e6, "Offset");
  const limit = integer(args.limit ?? 20, 1, 50, "Limit");
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT ${columns} FROM site_source_checks c WHERE c.site_url=?1 AND c.fact=?2 AND (?3='' OR c.url=?3)
       AND (?4=1 OR ${latest}) ORDER BY c.checked_at DESC,c.revision DESC,c.id LIMIT ?5 OFFSET ?6`,
  ).bind(site.site_url, fact, url, Number(args.include_history === true), limit + 1, offset).all<SourceCheck>());
  return { checks: results.slice(0, limit), next: results.length > limit ? offset + limit : null };
});
