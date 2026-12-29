import { operation, fail, type Steps } from "./effects/program";
import { validGrants, type Grants } from "./grants";
import type { AccessMode, Env } from "./registry";
import { PROVIDERS } from "./sites/model";
import { getSite, type Args } from "./sites/store";
import { choice, integer, listField } from "./sites/validate";
import { isRecord } from "./util";

export interface Permission {
  scope: "read" | "write";
  grants: Grants | null;
  mode: AccessMode;
}

export const pinnedSite = operation(function* (env: Env, args: Args) {
  if (args.grants != null) return yield* fail("A website connection takes its links from the saved site.");
  const site = yield* getSite({ env, tokenId: "dashboard", scope: "read" }, args);
  if (site.revision !== integer(args.revision, 1, 1e9, "Site revision"))
    return yield* fail("The site changed. Reload its profile before granting access.");
  const keys = [...PROVIDERS, "pagespeed"] as const;
  const allowed = args.providers === undefined ? [...Object.keys(site.properties), "pagespeed"] :
    listField(args.providers, "providers", keys.length, 32);
  const grants: Grants = { sites: [site.site_url] };
  for (const value of allowed) {
    const provider = choice(value, keys);
    if (provider === "pagespeed") { grants.pagespeed = []; continue; }
    const link = site.properties[provider];
    if (!link) return yield* fail("Grant only providers linked to this site.");
    grants[provider] = [link];
  }
  return grants;
});

export const permissionFor = operation(function* (env: Env, args: Args): Steps<Permission> {
  const scope = choice(args.scope ?? "read", ["read", "write"] as const);
  const mode = choice(args.mode ?? "direct", ["direct", "review", "site"] as const);
  if (mode === "site") return { scope, mode, grants: yield* pinnedSite(env, args) };
  if (args.site_url != null || args.providers != null || args.revision != null)
    return yield* fail("Select website access to limit this agent to a saved site.");
  const grants = args.grants ?? null;
  if (grants !== null && !validGrants(grants)) return yield* fail("Check the connector selection and property identifiers.");
  return { scope, grants, mode };
});

export function restricted(value: unknown): Permission | null {
  if (!isRecord(value)) return null;
  const { grants, mode, scope } = value;
  if (mode !== "site" && mode !== "review") return null;
  if (scope !== "read" && scope !== "write") return null;
  if (grants !== null && !validGrants(grants)) return null;
  if (mode === "site" && (grants?.sites?.length !== 1 ||
      Object.entries(grants).some(([ns, properties]) => ns !== "pagespeed" && properties.length !== 1))) return null;
  return { grants, mode, scope };
}

export function storedPermission(permission: Permission) {
  const { scope, grants } = permission;
  if (permission.mode === "direct") return { scope, grants, policy: null };
  return { scope: "read" as const, grants: {}, policy: permission };
}
