import { OAuthAuthorizationServer, type GrantSummary, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { Env } from "./registry";
import { OpError } from "./util";

export function agentServer(origin: string) {
  return new OAuthAuthorizationServer<Env>({
    issuer: origin, authorizeEndpoint: "/agent-oauth/authorize", tokenEndpoint: "/agent-oauth/token",
    clientRegistrationEndpoint: "/agent-oauth/register", scopesSupported: ["read", "write"],
    resources: [origin + "/mcp", origin + "/mcp/connect"], defaultResource: origin + "/mcp",
  });
}

export async function locateGrant(api: OAuthHelpers, userId: string, test: (grant: GrantSummary) => boolean) {
  let cursor: string | undefined;
  for (let i = 0; i < 12; i++) {
    const page = await api.listUserGrants(userId, { cursor, limit: 100 });
    const found = page.items.find(test);
    if (found || !page.cursor) return found;
    cursor = page.cursor;
  }
  throw new OpError("Could not confirm the original agent grant. Check Agent access.");
}
