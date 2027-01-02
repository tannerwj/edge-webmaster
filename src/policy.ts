import { operation, fail, type Steps } from "./effects/program";
import { validGrants, type Grants } from "./grants";
import type { AccessMode, Env } from "./registry";
import { PROVIDERS, SUBMISSION_LEVELS, type Onboarding, type Properties, type SubmissionAccess } from "./sites/model";
import { getSite, type Args } from "./sites/store";
import { choice, integer, listField } from "./sites/validate";
import { isRecord, OpError } from "./util";

export interface Permission {
  onboarding?: Onboarding;
  submissions?: SubmissionAccess;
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

const pinnedSite = operation(function* (env: Env, args: Args) {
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
  return { grants, links: site.properties };
});

function setupSettings(links: Properties, args: Args) {
  let { onboarding, submissions } = args;
  if (args.preset !== undefined) {
    if (args.providers !== undefined || onboarding !== undefined || submissions !== undefined)
      throw new OpError("Choose managed access or custom permissions separately.");
    const preset = choice(args.preset, ["managed", "review"] as const);
    submissions = preset === "managed" ? "all" : undefined;
    onboarding = { gsc: "domain_cloudflare", bing: true, indexnow: true,
      ...(!links.ga4 && args.analytics_account ? { ga4: args.analytics_account } : {}) };
  } else if (args.analytics_account !== undefined) throw new OpError("Choose GA4 under Property setup for custom access.");
  if (onboarding !== undefined && !validSetup(onboarding)) throw new OpError("Choose valid setup options and a parent Analytics account or skip GA4.");
  const missing = Object.entries(onboarding ?? {}).filter(([key]) => !Object.hasOwn(links, key));
  return { onboarding: missing.length ? Object.fromEntries(missing) as Onboarding : undefined,
    submissions: submissions === undefined ? undefined : choice(submissions, SUBMISSION_LEVELS) };
}

export const permissionFor = operation(function* (env: Env, args: Args): Steps<Permission> {
  const scope = choice(args.scope ?? "read", ["read", "write"] as const);
  const mode = choice(args.mode ?? "direct", ["direct", "review", "site"] as const);
  const setup = ["onboarding", "submissions", "preset", "analytics_account"].some(key => args[key] !== undefined);
  if (setup && (scope !== "write" || mode !== "site"))
    return yield* fail("Property setup and submission permissions require write access to one saved website.");
  if (mode === "site") {
    const { grants, links } = yield* pinnedSite(env, args);
    return { scope, mode, grants, ...setupSettings(links, args) };
  }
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

function pinnedSetup(setup: unknown, grants: Grants | null): setup is Onboarding {
  return validSetup(setup) && !!grants && !Object.keys(setup).some(key => grants[key]);
}

function basePermission({ scope, grants, mode }: Args): Permission | null {
  if (mode !== "site" && mode !== "review") return null;
  if (scope !== "read" && scope !== "write") return null;
  if (grants !== null && !validGrants(grants)) return null;
  if (mode === "site" && !pinned(grants)) return null;
  return { scope, grants, mode };
}

export function restricted(value: unknown): Permission | null {
  if (!isRecord(value)) return null;
  const permission = basePermission(value);
  if (!permission) return null;
  const { submissions, onboarding } = value;
  if (submissions === undefined && onboarding === undefined) return permission;
  if (permission.scope !== "write" || permission.mode !== "site") return null;
  if (submissions !== undefined) {
    const level = SUBMISSION_LEVELS.find(key => key === submissions);
    if (!level) return null;
    permission.submissions = level;
  }
  if (onboarding !== undefined) {
    if (!pinnedSetup(onboarding, permission.grants)) return null;
    permission.onboarding = onboarding;
  }
  return permission;
}

export function storedPermission(permission: Permission) {
  const { scope, grants } = permission;
  if (permission.mode === "direct") return { scope, grants, policy: null };
  return { scope: "read" as const, grants: {}, policy: permission };
}
