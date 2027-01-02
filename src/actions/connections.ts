import { snapshotCredentials } from "../creds";
import { operation, platform, sha256Hex, fail } from "../effects/program";
import { GOOGLE_CREDENTIAL_KEYS } from "../google";
import { PACKS } from "../packs";
import type { Env, ToolCtx } from "../registry";
import { tokenStillActive } from "../store";
import { currentWebsites } from "../agent-websites";
import { restricted } from "../policy";
import { isRecord, nowSec } from "../util";
import type { Service, Target } from "./model";

function keys(provider: Service, property: string) {
  if (provider === "gsc") return GOOGLE_CREDENTIAL_KEYS;
  return provider === "indexnow" ? ["cred:indexnow:" + property] : ["cred:bing"];
}

export const connection = operation(function* (env: Env, p: Target) {
  const bindings = yield* snapshotCredentials(env, keys(p.provider, p.property));
  const snapshot = bindings.credentialSnapshot;
  const service = PACKS.find(pack => pack.namespace === p.provider)!;
  const tool = service.tools.find(t => t.write && t.name === p.operation);
  if (!snapshot.size || !tool || !(yield* service.credentialsPresent(bindings)))
    return yield* fail("Configure the provider connection before proposing or sending this action.");
  return { tool, service, bindings, version: yield* sha256Hex(JSON.stringify([...snapshot])) };
});

const checkSite = operation(function* (env: Env, actor: string, original: unknown, p: Target) {
  const permission = restricted(original);
  if (permission?.mode !== "site") return yield* fail("Check the proposing connection.");
  const site = (yield* currentWebsites(env, actor, permission)).sites.get(p.site_url);
  if (site?.scope !== "write" || !site.grants[p.provider]?.includes(p.property))
    return yield* fail("The proposing agent's grants have changed.");
});

export const checkActor = operation(function* (ctx: ToolCtx, actor: string, p: Target) {
  if (!ctx.administrator) return yield* fail("Use the dashboard to review this proposal.");
  if (actor === "dashboard") return;
  if (actor.startsWith("oauth:")) {
    const { agentServer, locateGrant } = yield* platform(() => import("../oauth-server"));
    const api = agentServer(ctx.administrator.origin).getOAuthApi(ctx.env);
    const userId = encodeURIComponent(ctx.administrator.identity);
    const grant = yield* locateGrant(api, userId, g => isRecord(g.metadata) && g.metadata.actor === actor);
    if (!grant?.scope.includes("write") || (grant.expiresAt && grant.expiresAt <= nowSec()))
      return yield* fail("The same administrator who authorized this OAuth connection must approve it while the grant is active. Older clients may need to reconnect.");
    if (isRecord(grant.metadata) && grant.metadata.mode === "site")
      yield* checkSite(ctx.env, actor, { ...grant.metadata, scope: "write" }, p);
    return;
  }
  const active = yield* tokenStillActive(ctx.env, actor);
  if (active?.scope !== "write") return yield* fail("The proposing token expired or was revoked.");
  if (active.mode === "site") return yield* checkSite(ctx.env, actor, active, p);
  const grants = active.grants;
  const allowed = (ns: string, key: string) => !grants || grants[ns]?.length === 0 || grants[ns]?.includes(key);
  if (!allowed("sites", p.site_url) || !allowed(p.provider, p.property)) return yield* fail("The proposing agent's grants have changed.");
});
