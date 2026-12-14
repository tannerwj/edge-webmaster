import { PACKS } from "../packs";
import type { Env, ToolCtx } from "../registry";
import { tokenStillActive } from "../store";
import { isRecord, nowSec, OpError, sha256Hex } from "../util";
import type { Service, Target } from "./model";

function keys(provider: Service, property: string) {
  if (provider === "gsc") return ["cred:google_oauth_tokens", "cred:google_oauth_client", "cred:google_service_account"];
  return provider === "indexnow" ? ["cred:indexnow:" + property] : ["cred:bing"];
}

export async function connection(env: Env, p: Target) {
  const { results } = await env.DB.prepare(
    "SELECT key,value FROM settings WHERE key IN (SELECT value FROM json_each(?1)) ORDER BY key",
  ).bind(JSON.stringify(keys(p.provider, p.property))).all<{ key: string; value: string }>();
  const credentialSnapshot = new Map(results.map(row => [row.key, row.value]));
  const bindings: Env = { DB: env.DB, DEPLOYMENT_SECRET: env.DEPLOYMENT_SECRET, SETUP_TOKEN: env.SETUP_TOKEN, credentialSnapshot };
  const service = PACKS.find(pack => pack.namespace === p.provider)!;
  const tool = service.tools.find(t => t.write && t.name === p.operation);
  if (!results.length || !tool || !await service.credentialsPresent(bindings))
    throw new OpError("Configure the provider connection before proposing or sending this action.");
  return { tool, service, bindings, version: await sha256Hex(JSON.stringify([...credentialSnapshot])) };
}

export async function checkActor(ctx: ToolCtx, actor: string, p: Target) {
  if (!ctx.administrator) throw new OpError("Use the dashboard to review this proposal.");
  if (actor === "dashboard") return;
  if (actor.startsWith("oauth:")) {
    const { agentServer, locateGrant } = await import("../oauth-server");
    const api = agentServer(ctx.administrator.origin).getOAuthApi(ctx.env);
    const userId = encodeURIComponent(ctx.administrator.identity);
    const grant = await locateGrant(api, userId, g => isRecord(g.metadata) && g.metadata.actor === actor);
    if (!grant?.scope.includes("write") || (grant.expiresAt && grant.expiresAt <= nowSec()))
      throw new OpError("The same administrator who authorized this OAuth connection must approve it while the grant is active. Older clients may need to reconnect.");
    return;
  }
  const active = await tokenStillActive(ctx.env, actor);
  if (active?.scope !== "write") throw new OpError("The proposing token expired or was revoked.");
  const allowed = (ns: string, key: string) => !active.grants || active.grants[ns]?.length === 0 || active.grants[ns]?.includes(key);
  if (!allowed("sites", p.site_url) || !allowed(p.provider, p.property)) throw new OpError("The proposing agent's grants have changed.");
}
