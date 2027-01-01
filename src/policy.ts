import { operation, fail, type Steps } from "./effects/program";
import { validGrants, type Grants } from "./grants";
import type { AccessMode, Env } from "./registry";
import { PROVIDERS, type Onboarding } from "./sites/model";
import { getSite, type Args } from "./sites/store";
import { choice, integer, listField } from "./sites/validate";
import { isRecord } from "./util";

export interface Permission {
  onboarding?: Onboarding;
  scope: "read" | "write";
  grants: Grants | null;
  mode: AccessMode;
}

function validSetup(value: unknown): value is Onboarding {
  if (!isRecord(value) || !Object.keys(value).length) return false;
  return Object.entries(value).every(([key, setting]) => {
    if (key === "gsc") return setting === "domain" || setting === "domain_cloudflare" || setting === "prefix";
    if (key === "ga4") return typeof setting === "string" && /^[1-9]\d{0,21}$/.test(setting);
    return (key === "bing" || key === "indexnow") && setting === true;
  });
}

export const pinnedSite = operation(function* (env: Env, args: Args) {
  if (args.grants != null) return yield* fail("A website connection takes its links from the saved site.");
  const site = yield* getSite({ env, tokenId: "dashboard", scope: "read" }, args);
  if (args.onboarding && Object.keys(site.properties).some(ns => Object.hasOwn(args.onboarding!, ns)))
    return yield* fail("Choose setup only for unlinked providers. Existing links must be managed by the owner.");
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
  const onboarding = args.onboarding;
  if (onboarding !== undefined) {
    if (scope !== "write" || mode !== "site") return yield* fail("Property setup requires write access to one saved website.");
    if (!validSetup(onboarding)) return yield* fail("Choose setup providers and a numeric Analytics account ID for GA4.");
    return { scope, mode, grants: yield* pinnedSite(env, args), onboarding };
  }
  if (mode === "site") return { scope, mode, grants: yield* pinnedSite(env, args) };
  if (args.site_url != null || args.providers != null || args.revision != null)
    return yield* fail("Select website access to limit this agent to a saved site.");
  const grants = args.grants ?? null;
  if (grants !== null && !validGrants(grants)) return yield* fail("Check the connector selection and property identifiers.");
  return { scope, grants, mode };
});

function pinned(grants: Grants | null) {
  return grants?.sites?.length === 1 &&
    Object.entries(grants).every(([ns, properties]) => ns === "pagespeed" ? !properties.length : properties.length === 1);
}

export function restricted(value: unknown): Permission | null {
  if (!isRecord(value)) return null;
  const { grants, mode, scope, onboarding } = value;
  if (mode !== "site" && mode !== "review") return null;
  if (scope !== "read" && scope !== "write") return null;
  if (grants !== null && !validGrants(grants)) return null;
  if (mode === "site" && !pinned(grants)) return null;
  if (onboarding !== undefined) {
    if (mode !== "site" || scope !== "write" || !validSetup(onboarding) || !grants ||
        Object.keys(onboarding).some(k => grants[k])) return null;
    return { grants, mode, scope, onboarding };
  }
  return { grants, mode, scope };
}

export function storedPermission(permission: Permission) {
  const { scope, grants } = permission;
  if (permission.mode === "direct") return { scope, grants, policy: null };
  return { scope: "read" as const, grants: {}, policy: permission };
}
