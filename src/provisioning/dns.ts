import * as Effect from "effect/Effect";
import { snapshotCredentials } from "../creds";
import { fail, operation } from "../effects/program";
import { cloudflareCall, cloudflareZoneId } from "../packs/cloudflare";
import type { ToolCtx } from "../registry";
import type { Guidance } from "../sites/discovery-model";
import { isRecord, str } from "../util";
import { retryLabel } from "./state";

const help = "Check Zone Read and DNS Write for this exact Cloudflare zone, or publish gsc.get_verification_proof using separate DNS access. Recheck DNS before retrying.";

export const checkDns = operation(function* (ctx: ToolCtx, site: string, setup: Guidance) {
  const dns = setup.dns;
  if (!dns || ctx.scope !== "write" || ctx.onboarding?.gsc !== "domain_cloudflare") return;
  const env = yield* snapshotCredentials(ctx.env, ["cred:cloudflare"]);
  const zone = yield* Effect.orElseSucceed(cloudflareZoneId(env, site), () => null);
  dns.zone = zone ? "confirmed" : "unavailable";
  if (zone) {
    const query = new URLSearchParams({ type: "TXT", name: new URL(site).hostname, per_page: "1" });
    const data = yield* Effect.orElseSucceed(cloudflareCall(env, "/zones/" + zone + "/dns_records?" + query), () => null);
    dns.records_read = Array.isArray(data?.result) ? "confirmed" : "unavailable";
  }
  if (dns.records_read === "confirmed") {
    dns.optional_method = "gsc.publish_verification_txt";
    setup.instructions = "Cloudflare can read this exact zone. DNS Write is unverified. You may try gsc.publish_verification_txt once. " + setup.instructions;
  } else {
    setup.instructions = "Cloudflare could not confirm " + (zone ? "DNS record access" : "the exact zone") + ". " + setup.instructions;
  }
});

// The server obtains the content from Google. Neither zone, name, nor TXT data
// is accepted from the caller. Never return other TXT records or provider errors.
const add = operation(function* (ctx: ToolCtx, site: string, name: string, token: string) {
  const env = yield* snapshotCredentials(ctx.env, ["cred:cloudflare"]);
  const zone = yield* cloudflareZoneId(env, site);
  const path = "/zones/" + zone + "/dns_records";
  const query = new URLSearchParams({ type: "TXT", name, per_page: "100" });
  const list = yield* cloudflareCall(env, path + "?" + query);
  const content = '"' + token + '"';
  const match = (r: unknown) => isRecord(r) && r.type === "TXT" && r.name === name && (r.content === content || r.content === token);
  if (!Array.isArray(list.result)) return yield* fail(help);
  if (list.result.some(match)) return false;
  if (list.result.length >= 100) return yield* fail(help);
  const created = yield* cloudflareCall(env, path, "POST", { type: "TXT", name, content, ttl: 1 });
  if (!match(created.result)) return yield* fail(help);
  return true;
});

export const publishTxt = operation(function* (ctx: ToolCtx, site: string, proof: unknown, external: string | null) {
  const name = new URL(site).hostname;
  if (ctx.onboarding?.gsc !== "domain_cloudflare" || !isRecord(proof) || proof.name !== name ||
      proof.type !== "TXT" || !/^google-site-verification=[A-Za-z0-9_-]{1,180}={0,2}$/.test(str(proof.value)))
    return yield* fail("Only the approved domain's Google TXT proof can be published.");
  const created = yield* Effect.catch(add(ctx, site, name, str(proof.value)), () => fail(help + retryLabel(external)));
  return { type: "TXT", name, published: true, created, dns_write: created ? "confirmed" : "unverified",
    next_step: "Wait for public DNS, then use gsc.verify_site." };
});
