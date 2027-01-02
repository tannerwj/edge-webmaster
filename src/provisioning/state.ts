import { database, operation } from "../effects/program";
import { GOOGLE_CREDENTIAL_KEYS } from "../google";
import type { Env, ToolCtx } from "../registry";
import type { Onboarding } from "../sites/model";

export type Service = keyof Onboarding;
export interface Progress {
  provider: Service;
  state: "prepared" | "creating" | "created" | "streaming" | "uncertain" | "linked" | "retired";
  property: string | null;
  measurement_id: string | null;
  external_id: string | null;
  stream_external_id: string | null;
}
export interface Receipt extends Progress {
  credential: string;
  request: string | null;
  stream_request: string | null;
  sealed_key: string | null;
}

export const progress = operation(function* (env: Env, actor: string, site: string) {
  return (yield* database(() => env.DB.prepare(
    `SELECT provider,state,property,measurement_id,external_id,stream_external_id FROM site_provisioning WHERE site_url=?1 AND actor=?2
     UNION ALL
     SELECT p.key,'retired',NULL,NULL,NULL,NULL FROM sites s,json_each(s.properties) p
       WHERE s.site_url=?1 AND p.key IN ('gsc','ga4','bing','indexnow')
       AND NOT EXISTS (SELECT 1 FROM site_provisioning r WHERE r.site_url=?1 AND r.actor=?2 AND r.provider=p.key)`,
  ).bind(site, actor).all<Progress>())).results;
});

export const receipt = operation(function* (ctx: ToolCtx, site: string, provider: Service) {
  return yield* database(() => ctx.env.DB.prepare(
    "SELECT * FROM site_provisioning WHERE site_url=?1 AND actor=?2 AND provider=?3",
  ).bind(site, ctx.tokenId, provider).first<Receipt>());
});

const vacant = `EXISTS (SELECT 1 FROM sites WHERE site_url=?1 AND json_type(properties,'$.' || ?3) IS NULL)
  AND (?3!='indexnow' OR NOT EXISTS (SELECT 1 FROM settings WHERE key='cred:indexnow:' || ?1))
  AND (substr(?2,1,4)!='tok_' OR EXISTS (SELECT 1 FROM agent_tokens WHERE id=?2 AND (expires_at IS NULL OR expires_at>unixepoch())))`;

// Compare the complete encrypted snapshot in the same statement as the
// reservation or link. Reconnecting a provider invalidates an in-flight proof.
function unchanged(start: number) {
  return `(?3='indexnow' OR (SELECT json_group_array(json_array(key,value)) FROM
    (SELECT key,value FROM settings WHERE key IN (SELECT value FROM json_each(?${start})) ORDER BY key))=?${start+1})
    AND coalesce((SELECT version FROM agent_websites WHERE actor=?2),0)=?${start+2}`;
}

function snapshot(ctx: ToolCtx, t: Target) {
  return [JSON.stringify(t.provider === "bing" ? ["cred:bing"] : GOOGLE_CREDENTIAL_KEYS),
    JSON.stringify([...(ctx.env.credentialSnapshot ?? [])]), ctx.websiteVersion ?? 0];
}

export interface Target {
  site: string;
  provider: Service;
  credential: string;
}

export function retryLabel(id: string | null) {
  return id ? " Expected external_id=" + JSON.stringify(id) + "." : " This earlier receipt retained only a digest. Check the original request.";
}

export const begin = operation(function* (ctx: ToolCtx, t: Target, request: string, external: string, sealed: string | null = null) {
  return yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO site_provisioning(site_url,actor,provider,credential,request,sealed_key,external_id,state,updated_at)
     SELECT ?1,?2,?3,?4,?5,?6,?7,iif(?3='ga4','creating','prepared'),unixepoch()
     WHERE ${vacant} AND ${unchanged(8)} ON CONFLICT DO NOTHING RETURNING *`,
  ).bind(t.site, ctx.tokenId, t.provider, t.credential, request, sealed, external, ...snapshot(ctx,t)).first<Receipt>());
});

type Transition = Pick<Receipt, "state"> & Partial<Pick<Receipt, "property" | "stream_request" | "stream_external_id" | "measurement_id">>;

export const advance = operation(function* (ctx: ToolCtx, t: Target, before: Receipt["state"], next: Transition) {
  return yield* database(() => ctx.env.DB.prepare(
    `UPDATE site_provisioning SET state=?6, property=coalesce(?7,property),stream_request=coalesce(?8,stream_request),
       stream_external_id=coalesce(?9,stream_external_id),measurement_id=?10,sealed_key=NULL,updated_at=unixepoch()
     WHERE site_url=?1 AND actor=?2 AND provider=?3 AND credential=?4 AND state=?5 AND ${vacant} AND ${unchanged(11)} RETURNING *`,
  ).bind(t.site,ctx.tokenId,t.provider,t.credential,before,next.state,next.property ?? null,next.stream_request ?? null,
    next.stream_external_id ?? null, next.measurement_id ?? null, ...snapshot(ctx,t)).first<Receipt>());
});

export const releaseCreation = operation(function* (ctx: ToolCtx, t: Target) {
  yield* database(() => ctx.env.DB.prepare(
    "DELETE FROM site_provisioning WHERE site_url=?1 AND actor=?2 AND provider='ga4' AND credential=?3 AND state='creating'",
  ).bind(t.site, ctx.tokenId, t.credential).run());
});
