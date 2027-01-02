import { submissionTool } from "./actions/tools";
import { currentWebsites } from "./agent-websites";
import { operation, fail, type Steps } from "./effects/program";
import type { Permission } from "./policy";
import { onboardingTools } from "./provisioning/tools";
import type { Env, ToolCtx, ToolDef } from "./registry";
import { siteRoot } from "./sites/validate";
import { isRecord, str } from "./util";

const portfolio = new Set(["sites_list_sites", "sites_inbox", "sites_portfolio", "sites_discover"]);

function websiteSchema(tool: ToolDef, multiple: boolean) {
  if (!multiple || tool.name !== "ga4_create_property") return tool.inputSchema;
  const { properties, required } = tool.inputSchema;
  return { ...tool.inputSchema, required: [...(Array.isArray(required) ? required : []), "site_url"],
    properties: { ...(isRecord(properties) ? properties : {}), site_url: { type: "string", description: "Exact assigned HTTPS root." } } };
}

function additional(p: Permission) {
  const tools = p.onboarding ? onboardingTools(p.onboarding) : [];
  if (p.submissions) tools.push(submissionTool(p.submissions));
  return tools;
}

export const websiteTools = operation(function* (env: Env, actor: string, base: Permission, common: ToolDef[]): Steps<ToolDef[]> {
  const { sites, version, label } = yield* currentWebsites(env, actor, base);
  const roots = [...sites.keys()];
  const extra = [...sites.values()].sort((a,b) => Number(a.submissions === "all") - Number(b.submissions === "all")).flatMap(additional);
  const writable = [...sites.values()].some(p => p.scope === "write");
  const tools = new Map([...common, ...extra].filter(t => !t.write || writable || base.scope === "read").map(t => [t.name, t]));
  const invoke = operation(function* (tool: ToolDef, ctx: ToolCtx, args: Record<string, unknown>) {
    if (roots.length > 1 && portfolio.has(tool.name) && (tool.name !== "sites_inbox" || !args.site_url))
      return yield* tool.handler({ ...ctx, mode: "site", grants: { sites: roots }, websiteAccess: sites }, args);
    const root = roots.length === 1 ? roots[0]! : siteRoot(str(args.site_url).replace(/^sc-domain:/, ""));
    const site = sites.get(root);
    if (!site) return yield* fail("This connection does not have access to that site. Check sites.list_sites.");
    const scope = ctx.scope === "read" ? "read" : site.scope;
    if (tool.write && scope !== "write") return yield* fail("This website is read-only for this connection.");
    if (tool.name === "gsc_publish_verification_txt" && site.onboarding?.gsc !== "domain_cloudflare")
      return yield* fail("Cloudflare TXT publishing is not approved for this website.");
    return yield* tool.handler({ ...ctx, ...site, scope, agentName: label ?? ctx.agentName, websiteVersion: version }, args);
  });
  return [...tools.values()].map(tool => ({ ...tool, inputSchema: websiteSchema(tool, roots.length > 1),
    handler: (ctx, args) => invoke(tool, ctx, args) }));
});
