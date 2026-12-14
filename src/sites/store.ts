import type { ToolCtx } from "../registry";
import { nowSec, OpError, str } from "../util";
import { CHANGE_KINDS, type Site, type SiteSummary, type SiteChange, type Properties } from "./model";
import { choice, integer, listField, profileFor, propertiesFor, sitePage, siteRoot, textField } from "./validate";

export type Args = Record<string, unknown>;

interface SiteRow extends SiteSummary {
  profile: string;
  properties: string;
}

function canUse(ctx: ToolCtx, ns: string, property: string) {
  if (!ctx.grants) return true;
  const grant = ctx.grants[ns];
  return Array.isArray(grant) && (!grant.length || grant.includes(property));
}

function authorizedSite(ctx: ToolCtx, value: unknown) {
  const root = siteRoot(value);
  if (!canUse(ctx, "sites", root)) throw new OpError("This agent does not have access to that site.");
  return root;
}

function visibleProperties(ctx: ToolCtx, properties: Properties): Properties {
  return Object.fromEntries(Object.entries(properties).filter(([ns, id]) => canUse(ctx, ns, id)));
}

function parseSite(ctx: ToolCtx, row: SiteRow): Site {
  return { ...row, profile: JSON.parse(row.profile), properties: visibleProperties(ctx, JSON.parse(row.properties)) };
}

export async function getSite(ctx: ToolCtx, args: Args): Promise<Site> {
  const root = authorizedSite(ctx, args.site_url);
  const row = await ctx.env.DB.prepare("SELECT * FROM sites WHERE site_url = ?1").bind(root).first<SiteRow>();
  if (!row) throw new OpError("Site not found. Add it in Sites or use sites.save_site first.");
  return parseSite(ctx, row);
}

export async function listSites(ctx: ToolCtx, args: Args) {
  const limit = integer(args.limit ?? 50, 1, 100, "Limit");
  const permitted = ctx.grants ? ctx.grants.sites : [];
  if (!permitted) throw new OpError("This agent does not have access to Sites.");
  const { results } = await ctx.env.DB.prepare(
    `SELECT site_url, name, revision, created_at, updated_at, properties FROM sites
     WHERE site_url > ?1 AND (?2 IS NULL OR site_url IN (SELECT value FROM json_each(?2))) ORDER BY site_url LIMIT ?3`,
  ).bind(str(args.after), permitted.length ? JSON.stringify(permitted) : null, limit + 1)
    .all<SiteSummary & { properties: string }>();
  const sites = results.slice(0, limit).map(row => ({
    ...row, properties: visibleProperties(ctx, JSON.parse(row.properties)),
  }));
  return { sites, next: results.length > limit ? sites.at(-1)?.site_url : null };
}

async function permittedMapping(ctx: ToolCtx, args: Args, root: string) {
  if (args.properties === undefined) return null;
  if (ctx.grants || (ctx.mode && ctx.mode !== "direct")) throw new OpError("Only a workspace administrator or unrestricted writer can link properties.");
  const mapped = propertiesFor(args.properties, root);
  const active = await ctx.env.DB.prepare("SELECT 1 FROM site_clarity WHERE site_url=?1").bind(root).first();
  if (active) mapped.clarity = root;
  else if (mapped.clarity) throw new OpError("Manage Clarity in Connections.");
  return JSON.stringify(mapped);
}

export async function saveSite(ctx: ToolCtx, args: Args) {
  const root = authorizedSite(ctx, args.site_url);
  const revision = integer(args.revision ?? 0, 0, Number.MAX_SAFE_INTEGER, "Revision");
  const mapping = await permittedMapping(ctx, args, root);
  const name = textField(args.name, "Site name", 100, true);
  const profile = JSON.stringify(profileFor(args.profile));
  const now = nowSec();
  const stmt = revision === 0 ? ctx.env.DB.prepare(
    `INSERT INTO sites (site_url, name, profile, properties, created_at, updated_at)
     VALUES (?1, ?2, ?3, COALESCE(?4, '{}'), ?5, ?5) ON CONFLICT DO NOTHING RETURNING *`,
  ).bind(root, name, profile, mapping, now) : ctx.env.DB.prepare(
    `UPDATE sites SET name=?2, profile=?3, properties=COALESCE(?4,properties), updated_at=?5, revision=revision+1
     WHERE site_url=?1 AND revision=?6 RETURNING *`,
  ).bind(root, name, profile, mapping, now, revision);
  const row = await stmt.first<SiteRow>();
  if (!row) throw new OpError("The site already exists or has changed. Reload its context and use the current revision.");
  return parseSite(ctx, row);
}

interface ChangeRow extends Omit<SiteChange, "urls"> { urls: string }

function parseChange(row: ChangeRow): SiteChange {
  return { ...row, urls: JSON.parse(row.urls) };
}

const changeFields = "id, site_url, kind, title, urls, notes, occurred_at, recorded_at, external_id";

export async function changesFor(ctx: ToolCtx, site: string, limit: number, since = 0) {
  const { results } = await ctx.env.DB.prepare(
    `SELECT ${changeFields} FROM site_changes WHERE site_url=?1 AND occurred_at>=?2 ORDER BY occurred_at DESC, id DESC LIMIT ?3`,
  ).bind(site, since, limit).all<ChangeRow>();
  return results.map(parseChange);
}

export async function getChange(ctx: ToolCtx, args: Args) {
  const site = await getSite(ctx, args);
  const row = await ctx.env.DB.prepare(`SELECT ${changeFields} FROM site_changes WHERE site_url=?1 AND id=?2`)
    .bind(site.site_url, textField(args.id, "Change ID", 80, true)).first<ChangeRow>();
  if (!row) throw new OpError("No matching change on this site.");
  return parseChange(row);
}

export async function listChanges(ctx: ToolCtx, args: Args) {
  const site = await getSite(ctx, args);
  const limit = integer(args.limit ?? 15, 1, 100, "Limit");
  const since = integer(args.since ?? 0, 0, Number.MAX_SAFE_INTEGER, "Start time");
  return { changes: await changesFor(ctx, site.site_url, limit, since) };
}

export async function recordChange(ctx: ToolCtx, args: Args) {
  const { site_url } = await getSite(ctx, args);
  const kind = choice(args.kind ?? "note", CHANGE_KINDS);
  const title = textField(args.title, "Title", 200, true);
  const notes = textField(args.notes, "Notes", 2000);
  const urls = listField(args.urls, "URLs", 50, 2048).map(value => sitePage(value, site_url));
  const external = textField(args.external_id, "External ID", 180) || null;
  const now = nowSec();
  const occurred = integer(args.occurred_at ?? now, 1, now + 300, "Change time (Unix seconds)");
  const insert = ctx.env.DB.prepare(
    `INSERT INTO site_changes (id, site_url, kind, title, urls, notes, occurred_at, recorded_at, actor, external_id)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) ON CONFLICT(site_url,external_id) DO NOTHING RETURNING ${changeFields}`,
  ).bind(crypto.randomUUID(), site_url, kind, title, JSON.stringify(urls), notes, occurred, now, ctx.tokenId, external);
  const row = await insert.first<ChangeRow>();
  if (row) return { change: parseChange(row), created: true };
  const existing = await ctx.env.DB.prepare(`SELECT ${changeFields} FROM site_changes WHERE site_url=?1 AND external_id=?2`)
    .bind(site_url, external).first<ChangeRow>();
  if (!existing) throw new OpError("Check the deployment history before retrying.");
  if (existing.title !== title || existing.kind !== kind || existing.notes !== notes || existing.urls !== JSON.stringify(urls) ||
      (args.occurred_at !== undefined && existing.occurred_at !== occurred))
    throw new OpError("That external ID belongs to a different site change.");
  return { change: parseChange(existing), created: false };
}
