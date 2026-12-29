import { operation, platform, fail } from "./effects/program";
import { OAuthAuthorizationServer, type GrantSummary, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { Env } from "./registry";

export function agentServer(origin: string) {
  return new OAuthAuthorizationServer<Env>({
    issuer: origin, authorizeEndpoint: "/agent-oauth/authorize", tokenEndpoint: "/agent-oauth/token",
    clientRegistrationEndpoint: "/agent-oauth/register", scopesSupported: ["read", "write"],
    resources: [origin + "/mcp", origin + "/mcp/connect"], defaultResource: origin + "/mcp",
  });
}

export const locateGrant = operation(function* (api: OAuthHelpers, userId: string, test: (grant: GrantSummary) => boolean) {
  let cursor: string | undefined;
  for (let i = 0; i < 12; i++) {
    const page = yield* platform(() => api.listUserGrants(userId, { cursor, limit: 100 }));
    const found = page.items.find(test);
    if (found || !page.cursor) return found;
    cursor = page.cursor;
  }
  return yield* fail("Could not confirm the original agent grant. Check Agent access.");
});
