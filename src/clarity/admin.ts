import { operation, database, sha256Hex, fail } from "../effects/program";
import { sealSecret } from "../creds";
import type { ToolCtx } from "../registry";
import { siteTool } from "../sites/definition";
import type { Args } from "../sites/store";
import { integer, siteRoot, textField } from "../sites/validate";
import { nowSec, OpError } from "../util";

function check(ctx: ToolCtx) {
  if (!ctx.administrator) throw new OpError("Manage Clarity in Connections.");
  return ctx.env.DB;
}

const projects = operation(function* (ctx: ToolCtx, args: Args) {
  const after = textField(args.after, "After", 270);
  const { results } = yield* database(() => check(ctx).prepare(
    `SELECT s.name,s.site_url,s.revision,c.config_id,c.project_id,c.updated_at,c.cached_at,
        (SELECT COUNT(*) FROM site_pages WHERE site_url=s.site_url AND expectation='index') AS pages
       FROM sites s LEFT JOIN site_clarity c ON s.site_url=c.site_url WHERE s.site_url>?1 ORDER BY s.site_url LIMIT 101`,
  ).bind(after).all<{ site_url: string }>());
  return { sites: results.slice(0,100), next: results.length > 100 ? results[99]?.site_url : null };
});

function selection(args: Args) {
  return [siteRoot(args.site_url), integer(args.revision, 1, 1e12, "Site revision"), textField(args.config_id, "Connection ID", 50)] as const;
}

function changed(row: unknown) {
  if (!row) throw new OpError("Site or connection changed. Reload Connections and try again.");
  return { ok: true };
}

const connect = operation(function* (ctx: ToolCtx, args: Args) {
  const db = check(ctx);
  const project = textField(args.project_id, "Clarity project ID", 64, true).toLowerCase();
  if (!/^[a-z0-9_-]{3,64}$/.test(project)) return yield* fail("Use your Clarity project ID from the dashboard URL.");
  const key = textField(args.token, "Data export API token", 8192, true);
  if (!/^[a-zA-Z0-9._~+/=-]{16,}$/.test(key)) return yield* fail("Paste the Clarity export token without the Bearer prefix.");
  const sealed = yield* sealSecret(ctx.env, key);
  const tokenHash = yield* sha256Hex(key);
  const row = yield* database(() => db.prepare(
    `INSERT INTO site_clarity(site_url,config_id,project_id,credential,token_hash,updated_at)
      SELECT ?1,?4,?5,?6,?7,?8 FROM sites WHERE site_url=?1 AND revision=?2
      AND COALESCE((SELECT config_id FROM site_clarity WHERE site_url=?1),'')=?3
      ON CONFLICT(site_url) DO UPDATE SET config_id=excluded.config_id,project_id=excluded.project_id,
        credential=excluded.credential,token_hash=excluded.token_hash,updated_at=excluded.updated_at,cached_at=NULL,cache=NULL
      RETURNING site_url`,
  ).bind(...selection(args), crypto.randomUUID(), project, sealed, tokenHash, nowSec()).first());
  return changed(row);
});

const disconnect = operation(function* (ctx: ToolCtx, args: Args) {
  const row = yield* database(() => check(ctx).prepare(
    `DELETE FROM site_clarity WHERE site_url=?1 AND config_id=?3
      AND EXISTS(SELECT 1 FROM sites WHERE site_url=?1 AND revision=?2) RETURNING site_url`,
  ).bind(...selection(args)).first());
  return changed(row);
});

export const clarityAdministration = [
  siteTool("list_clarity", "Clarity projects", projects),
  siteTool("configure_clarity", "Save a project token", connect, {}, [], true),
  siteTool("disconnect_clarity", "Remove a project token", disconnect, {}, [], true),
];
