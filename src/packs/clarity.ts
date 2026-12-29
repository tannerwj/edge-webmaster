import { operation, database } from "../effects/program";
import { exportFor } from "../clarity/export";
import { obj, type ConnectorPack, type Env, type ToolCtx } from "../registry";
import { integer, siteRoot } from "../sites/validate";
import { str } from "../util";

const configured = operation(function* (env: Env) {
  const { results } = yield* database(() => env.DB.prepare("SELECT site_url FROM site_clarity ORDER BY site_url").all<{ site_url: string }>());
  return results.map(r => r.site_url);
});

const friction = operation(function* (ctx: ToolCtx, args: Record<string, unknown>) {
  const site = siteRoot(args.site_url);
  const limit = integer(args.limit ?? 25, 1, 100, "Limit");
  const offset = integer(args.offset ?? 0, 0, 1000, "Offset");
  const { tables, findings, ...report } = yield* exportFor(ctx.env, site);
  const rows = tables?.Pages ?? [];
  const pages = rows.slice(offset, offset + limit);
  return { site_url: site, ...report, pages, findings: findings?.filter(f => pages.some(p => p.page === f.url)),
    next: offset + limit < rows.length ? offset + limit : null };
});

export const clarityPack: ConnectorPack = {
  id: "microsoft-clarity", name: "Microsoft Clarity", namespace: "clarity", provider: "Microsoft",
  authType: "api-key", setupKind: "api-key", connectionId: "clarity", authLabel: "Project token", access: "Read-only",
  blurb: "Find dead clicks, repeated clicks, script errors and quick returns on public inventory pages.",
  examples: ["Where are clicks going unanswered?", "Which high-intent landing pages show signs of friction?"],
  recommendation: "Connect each site to its Clarity project. Refresh visitor friction in site reports to save a daily snapshot.",
  setupFields: [],
  credentialsPresent: operation(function* (env) { return !!(yield* database(() => env.DB.prepare("SELECT 1 FROM site_clarity LIMIT 1").first())); }),
  health: operation(function* (env) {
    const items = yield* configured(env);
    const unverified = yield* database(() => env.DB.prepare("SELECT 1 FROM site_clarity WHERE cached_at IS NULL LIMIT 1").first());
    const detail = unverified ? "Projects saved. Collect an export on each website to check access." : "All linked sites have received an export with their current token.";
    return { ok: !!items.length, verified: !unverified, detail, count: items.length, items };
  }),
  tools: [
    { namespace: "clarity", name: "clarity_list_sites", write: false, inputSchema: obj({ after: { type: "string" } }),
      description: "List up to 100 locally configured site roots. No export quota used. Pass next as after.",
      handler: operation(function* (ctx, args) {
        const sites = (yield* configured(ctx.env)).filter(s => s > str(args.after));
        return { sites: sites.slice(0,100), next: sites.length > 100 ? sites[99] : null };
      }) },
    { namespace: "clarity", name: "clarity_get_friction", write: false,
      description: "Get trailing 24h URL friction for public inventory pages. Uses Clarity export quota on first request per UTC day. Rates are fractions. Pass next as offset. Use sites.refresh with friction for history.",
      inputSchema: obj({ site_url: { type: "string" }, limit: { type: "integer" }, offset: { type: "integer" } }, ["site_url"]),
      handler: friction },
  ],
};
