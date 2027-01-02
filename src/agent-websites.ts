import * as Effect from "effect/Effect";
import { database, fail, operation } from "./effects/program";
import { permissionFor, restricted, type Permission, type Website } from "./policy";
import type { Grants } from "./grants";
import type { Onboarding } from "./sites/model";
import type { Env } from "./registry";
import type { Args } from "./sites/store";
import { integer, profileFor, siteRoot, textField } from "./sites/validate";
import { isRecord, OpError } from "./util";

export type Assignment = { label?: string; version: number; websites: Permission[] };
type Stored = { actor: string; label: string; version: number; websites: string };
const stale = "Website access changed. Reload Agent access before saving.";
export const rootOf = (p: Permission) => p.grants!.sites![0]!;

function decode(row: Stored): Assignment {
  const items: unknown[] = JSON.parse(row.websites);
  const websites = items.map(item => {
    const permission = restricted(item);
    if (permission?.mode !== "site") throw new OpError("Invalid website assignment. Check Agent access.");
    return permission;
  });
  return { label: row.label || undefined, version: row.version, websites };
}

export const assignments = operation(function* (env: Env, ids: string[]) {
  const { results } = yield* database(() => env.DB.prepare(
    "SELECT actor,label,version,websites FROM agent_websites WHERE actor IN (SELECT value FROM json_each(?1))",
  ).bind(JSON.stringify(ids)).all<Stored>());
  return new Map(results.map(row => [row.actor, decode(row)]));
});

type Link = { site_url: string; provider: keyof Onboarding; property: string };

// Resolve every tool call against today's assignment, including calls in a long-running batch.
export const currentWebsites = operation(function* (env: Env, actor: string, original: Permission) {
  const assignment = (yield* assignments(env, [actor])).get(actor);
  const permissions = assignment?.websites ?? [original];
  if (!permissions.length) return yield* fail("This connection was revoked.");
  const sites = new Map(permissions.map(p => [rootOf(p), { ...p, grants: { ...p.grants } as Grants }]));
  if (permissions.some(p => p.onboarding)) {
    const { results } = yield* database(() => env.DB.prepare(
      "SELECT site_url,provider,property FROM site_provisioning WHERE actor=?1 AND state='linked'",
    ).bind(actor).all<Link>());
    for (const { site_url, provider, property } of results) {
      const p = sites.get(site_url);
      if (p?.onboarding?.[provider] && property) p.grants[provider] = [property];
    }
  }
  return { sites, label: assignment?.label, version: assignment?.version ?? 0 };
});

function selection(item: unknown, scope: Permission["scope"]) {
  if (!isRecord(item) || item.grants != null) throw new OpError("Choose a website and its permissions.");
  const level = item.scope ?? scope;
  if (scope === "read" && level !== scope) throw new OpError("Reconnect with write access before allowing changes.");
  return { ...item, scope: level, mode: "site", site_url: siteRoot(item.site_url) };
}

function websitePermission(input: Args, saved: Map<string, Website>, previous: Permission[], added: string[]) {
  const site_url = siteRoot(input.site_url);
  if (input.keep === true) {
    const current = previous.find(p => rootOf(p) === site_url);
    if (!current) throw new OpError(stale);
    return current;
  }
  if (input.revision === 0) {
    if (saved.has(site_url)) throw new OpError("This website is already saved. Select it from the list to include its links.");
    added.push(site_url);
    return permissionFor(input, { site_url, revision: 0, properties: {} });
  }
  return permissionFor(input, saved.get(site_url));
}

export const connectionPlan = operation(function* (env: Env, args: Args, previous: Permission[] = []) {
  const added: string[] = [];
  if (args.mode !== "site") {
    if (args.websites !== undefined) return yield* fail("Choose website access for selected domains.");
    return { primary: permissionFor(args), websites: [], added };
  }
  if (args.grants != null) return yield* fail("Select website access without separate connector grants.");
  const scope = args.scope ?? "read";
  if (scope !== "read" && scope !== "write") return yield* fail("Choose read or write access.");
  const items = args.websites === undefined ? [args] : args.websites;
  if (!Array.isArray(items) || !items.length) return yield* fail("Choose at least one website, or revoke this connection.");
  const inputs = items.map(item => selection(item, scope));
  const roots = inputs.map(item => item.site_url);
  if (new Set(roots).size !== roots.length) return yield* fail("Select each website only once.");
  const { results } = yield* database(() => env.DB.prepare(
    "SELECT site_url,revision,properties FROM sites WHERE site_url IN (SELECT value FROM json_each(?1))",
  ).bind(JSON.stringify(roots)).all<Omit<Website,"properties"> & { properties: string }>());
  const saved = new Map(results.map(row => [row.site_url, { ...row, properties: JSON.parse(row.properties) }]));
  const websites = inputs.map(item => websitePermission(item, saved, previous, added));
  const primary = websites.find(p => p.scope === scope) ?? websites[0]!;
  return { primary, websites, added };
});

export type ConnectionPlan = { primary: Permission; websites: Permission[]; added: string[] };
export function assignmentStatements(env: Env, actor: string, plan: ConnectionPlan, version?: number, label = "") {
  const statements: D1PreparedStatement[] = [];
  if (plan.added.length) statements.push(env.DB.prepare(
    `INSERT INTO sites(site_url,name,profile,properties,created_at,updated_at)
     SELECT value,substr(value,9,length(value)-9),?2,'{}',unixepoch(),unixepoch() FROM json_each(?1)`,
  ).bind(JSON.stringify(plan.added), JSON.stringify(profileFor({}))));
  if (version !== undefined || plan.websites.length > 1) statements.push(env.DB.prepare(
    `INSERT INTO agent_websites(actor,version,websites,label,updated_at) VALUES (?1,?2,?3,?4,unixepoch())
     ON CONFLICT(actor) DO UPDATE SET version=excluded.version,label=excluded.label,websites=excluded.websites,updated_at=excluded.updated_at`,
  ).bind(actor, (version ?? 0) + 1, JSON.stringify(plan.websites), label));
  return statements;
}

function retiredAnalytics(before: Permission[], after: Permission[]) {
  const approved = new Map(after.map(p => [rootOf(p), p.onboarding?.ga4]));
  return before.filter(p => p.onboarding?.ga4 && p.onboarding.ga4 !== approved.get(rootOf(p))).map(rootOf);
}

export const editWebsites = operation(function* (env: Env, actor: string, original: unknown, body: Args) {
  const base = restricted(original);
  if (base?.mode !== "site" || !actor) return yield* fail("Choose a website connection to edit its domains.");
  const { version, websites, label: current } = (yield* assignments(env, [actor])).get(actor) ?? { version: 0, websites: [base] };
  const label = body.label === undefined ? current : textField(body.label, "Connection label", 80).replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, "").trim();
  if (!websites.length || version !== integer(body.version, 0, 1e9, "Access version")) return yield* fail(stale);
  if (!Array.isArray(body.websites)) return yield* fail("Supply the list of websites.");
  const plan = yield* connectionPlan(env, { mode: "site", scope: base.scope, websites: body.websites }, websites);
  const changed = websites.filter(p => !plan.websites.includes(p)).map(rootOf);
  const statements = assignmentStatements(env, actor, plan, version, label);
  statements.push(env.DB.prepare("INSERT INTO audit_log (ts,actor,action,detail) VALUES (unixepoch(),'setup-ui','agent.websites',?1)").bind(actor));
  if (changed.length) {
    const where = " WHERE actor=?1 AND site_url IN (SELECT value FROM json_each(?2))";
    const values = [actor, JSON.stringify(changed)];
    statements.push(
      env.DB.prepare("UPDATE site_actions SET status='withdrawn',updated_at=unixepoch(),decision='Website access changed.'" + where + " AND status='pending'").bind(...values),
      env.DB.prepare("DELETE FROM site_provisioning" + where + " AND state='prepared'").bind(...values));
  }
  const retired = retiredAnalytics(websites, plan.websites);
  if (retired.length) statements.push(env.DB.prepare(
    "UPDATE site_provisioning SET state='retired',updated_at=unixepoch() WHERE actor=?1 AND site_url IN (SELECT value FROM json_each(?2)) AND provider='ga4' AND state NOT IN ('linked','retired')",
  ).bind(actor, JSON.stringify(retired)));
  yield* Effect.mapError(database(() => env.DB.batch(statements)), () => new OpError(stale));
  return { version: version + 1, websites: plan.websites, label: label || undefined };
});
