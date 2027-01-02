import { snapshotCredentials } from "../creds";
import { database, fail, operation, sha256Hex } from "../effects/program";
import { GOOGLE_CREDENTIAL_KEYS } from "../google";
import { PACKS } from "../packs";
import type { ConnectorPack, ToolCtx, ToolDef } from "../registry";
import type { Onboarding } from "../sites/model";
import type { Args } from "../sites/store";
import { isRecord } from "../util";
import { analytics } from "./analytics";
import { proofStep } from "./proofs";
import { receipt, type Service } from "./state";
import { setupHint, steps } from "./access";

const available = operation(function* (ctx: ToolCtx, site: string, provider: Service) {
  const row = yield* receipt(ctx, site, provider);
  const mapping = yield* database(() => ctx.env.DB.prepare(
    "SELECT json_extract(properties,'$.' || ?2) AS property FROM sites WHERE site_url=?1",
  ).bind(site, provider).first<{ property: string | null }>());
  if (!mapping || row?.state === "retired" || (mapping.property && row?.state !== "linked"))
    return yield* fail("The owner must approve an existing or changed property. Refresh the website grant.");
  return row;
});

const connection = operation(function* (ctx: ToolCtx, site: string, provider: Service, pack: ConnectorPack) {
  const row = yield* available(ctx, site, provider);
  const keys = provider === "indexnow" ? ["cred:indexnow:" + site] : provider === "bing" ? ["cred:bing"] : GOOGLE_CREDENTIAL_KEYS;
  const env = yield* snapshotCredentials(ctx.env, keys);
  if (provider !== "indexnow" && !(yield* pack.credentialsPresent(env)))
    return yield* fail("Owner action required. Connect " + pack.name + " in Connections. See sites.readiness for setup steps.");
  if (provider === "indexnow" && row?.state !== "linked" && env.credentialSnapshot.size)
    return yield* fail("An IndexNow key already exists. Ask the owner to confirm the link in the site profile.");
  const credential = provider === "indexnow" ? "file" : yield* sha256Hex(JSON.stringify([...env.credentialSnapshot]));
  if (row && row.credential !== credential) return yield* fail("The provider connection changed. Ask the owner to check the property and authorize setup again.");
  if (provider === "indexnow" && row?.state === "linked" && !env.credentialSnapshot.size)
    return yield* fail("IndexNow was disconnected. Ask the owner to confirm the key in Connections.");
  return { row, credential, env };
});

const perform = operation(function* (ctx: ToolCtx, args: Args, pack: ConnectorPack, tool: ToolDef) {
  const provider = tool.namespace as Service;
  const site = ctx.grants?.sites?.[0];
  if (!site || ctx.mode !== "site" || ctx.scope !== "write" || !ctx.onboarding?.[provider])
    return yield* fail(setupHint(tool.name));
  if (provider === "ga4" && (tool.name === "ga4_create_web_stream" || args.site_url !== undefined) && args.site_url !== site)
    return yield* fail("Use the exact granted HTTPS site root for GA4.");
  const { row, credential, env } = yield* connection(ctx, site, provider, pack);
  const target = { provider, site, credential };
  const scoped = { ...ctx, env };
  return yield* (provider === "ga4" ? analytics(scoped, target, row, args, tool.name === "ga4_create_web_stream")
    : proofStep(scoped, target, row, tool, args));
});

function scopedTool(pack: ConnectorPack, tool: ToolDef): ToolDef {
  const schema = tool.inputSchema;
  const required = Array.isArray(schema.required) ? schema.required : [];
  const ga = tool.namespace === "ga4";
  const prepare = ["bing_add_site", "gsc_get_verification_proof", "gsc_publish_verification_txt", "indexnow_prepare_site"].includes(tool.name);
  const external = { external_id: { type: "string", description: "Non-secret retry label. Reuse for this step including fallback from TXT publishing to proof retrieval. Never use proof values or keys." } };
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const description = ga ? "Create once under the approved Analytics account. Only the property created by this grant can receive its web stream." : tool.description;
  return { ...tool, description: description + " One site only. Successful verification or stream creation links the new property automatically.",
    inputSchema: { ...schema, properties: { ...properties, ...(ga || prepare ? external : {}) }, required: ga ? [...required, "external_id"] : required },
    handler: (ctx, args) => perform(ctx, args, pack, tool) };
}

export function onboardingTools(setup: Onboarding) {
  const tools = PACKS.flatMap(pack => setup[pack.namespace as Service] ?
    pack.tools.filter(t => steps.has(t.name)).map(tool => scopedTool(pack, tool)) : []);
  if (setup.gsc === "domain_cloudflare") {
    const gsc = PACKS.find(p => p.namespace === "gsc")!;
    const proof = gsc.tools.find(t => t.name === "gsc_get_verification_proof")!;
    tools.push(scopedTool(gsc, { ...proof, name: "gsc_publish_verification_txt",
      description: "Fetch and add only Google's verification TXT to the approved Cloudflare zone. Zone Read and DNS Write required. Leaves existing records intact." }));
  }
  return tools;
}
