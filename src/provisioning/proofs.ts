import { openSecret, sealSecret } from "../creds";
import { fail, operation, sha256Hex } from "../effects/program";
import { indexKey, indexWarning, keyFile, verifyFile } from "../packs/indexnow";
import type { ToolCtx, ToolDef } from "../registry";
import type { Args } from "../sites/store";
import { textField } from "../sites/validate";
import { isRecord } from "../util";
import { publishTxt } from "./dns";
import { advance, begin, receipt, retryLabel, type Receipt, type Target } from "./state";

const changed = "Setup changed. Refresh sites.readiness. Only the owner can change or approve an existing mapping.";
const prepare = operation(function* (ctx: ToolCtx, t: Target, row: Receipt | null, args: Args, proof?: string) {
  const id = textField(args.external_id, "External ID", 180) || t.site;
  const signature = yield* sha256Hex(id);
  if (id === args.api_key || id.includes("google-site-verification=")) return yield* fail("Use a non-secret retry label for external_id.");
  const saved = row ?? (yield* begin(ctx, t, signature, id, proof)) ?? (yield* receipt(ctx, t.site, t.provider));
  if (!saved || saved.state !== "prepared" || saved.credential !== t.credential) return yield* fail(changed);
  if (saved.request !== signature) return yield* fail("Reuse the original external_id for this setup. The first preparation reserves it even if publishing fails." + retryLabel(saved.external_id));
  return saved;
});

const prepareIndex = operation(function* (ctx: ToolCtx, t: Target, row: Receipt | null, args: Args) {
  const file = keyFile(t.site, args.api_key);
  const sealed = row ? undefined : yield* sealSecret(ctx.env, JSON.stringify(file.key));
  const saved = yield* prepare(ctx, t, row, args, sealed);
  const key = indexKey(JSON.parse(yield* openSecret(ctx.env, saved.sealed_key!)));
  if (args.api_key !== undefined && args.api_key !== key) return yield* fail("This setup already has a different key. Omit api_key to retrieve the prepared file.");
  return { ...keyFile(t.site, key), ...(args.api_key == null ? { warning: indexWarning } : {}) };
});

const verifyIndex = operation(function* (ctx: ToolCtx, t: Target, row: Receipt, args: Args) {
  const key = indexKey(args.api_key);
  if (JSON.stringify(key) !== (yield* openSecret(ctx.env, row.sealed_key!))) return yield* fail("Use the key from indexnow.prepare_site for this grant.");
  yield* verifyFile(t.site, key);
  return { verified: true };
});

const requestProof = operation(function* (ctx: ToolCtx, t: Target, row: Receipt | null, tool: ToolDef, args: Args) {
  if (tool.name === "gsc_add_site") return yield* tool.handler(ctx, args);
  if (tool.name === "indexnow_prepare_site") return yield* prepareIndex(ctx, t, row, args);
  if (row) yield* prepare(ctx, t, row, args);
  const proof = yield* tool.handler(ctx, args);
  if (t.provider === "bing" && (!isRecord(proof) || proof.verified || !proof.meta_tag))
    return yield* fail("Bing already verified this site or returned no proof. Ask the owner to check the Bing property.");
  const saved = row ?? (yield* prepare(ctx, t, row, args));
  if (tool.name === "gsc_publish_verification_txt") return yield* publishTxt(ctx, t.site, proof, saved.external_id);
  return proof;
});

export const proofStep = operation(function* (ctx: ToolCtx, t: Target, row: Receipt | null, tool: ToolDef, args: Args) {
  const property = t.provider === "gsc" && ctx.onboarding?.gsc !== "prefix" ? "sc-domain:" + new URL(t.site).hostname : t.site;
  if (args.site_url !== property) return yield* fail("This grant requires the exact property " + property + ".");
  const verified = { site_url: property, verified: true, state: "verified", linked: true, ok: true };
  if (row?.state === "linked") return { ...verified, already_configured: true };
  if (!tool.name.endsWith("_verify_site")) return yield* requestProof(ctx, t, row, tool, args);
  if (row?.state !== "prepared") return yield* fail("Request this site's verification proof with this connection first. See sites.readiness.");
  const check = yield* (t.provider === "indexnow" ? verifyIndex(ctx, t, row, args) : tool.handler(ctx, args));
  if (!isRecord(check) || check.verified !== true) return check;
  if (!(yield* advance(ctx, t, "prepared", { state: "linked", property }))) return yield* fail(changed);
  return verified;
});
