import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Effect from "effect/Effect";
import { HttpStatusError } from "../effects/http";
import { fail, operation, sha256Hex, withReceipt, type Failure } from "../effects/program";
import { planProperty, planWebStream } from "../packs/ga4";
import type { ToolCtx } from "../registry";
import type { Args } from "../sites/store";
import { textField } from "../sites/validate";
import { isRecord, str } from "../util";
import { advance, begin, releaseCreation, retryLabel, type Receipt, type Target } from "./state";

const uncertain = "GA4 creation is in progress or delivery is uncertain. Check Analytics Admin before retrying. The owner can confirm an existing property in the site profile.";

function output(row: Receipt, stream: boolean, created: boolean) {
  const property_id = row.property;
  return { property: { name: "properties/" + property_id }, property_id, created, linked: row.state === "linked",
    ...(stream ? { measurement_id: row.measurement_id,
      next_step: "Return the measurement ID. Install tracking only with separate site authorization and the intended consent settings, then verify a visit in Realtime." } : {}) };
}

function confirmed(data: Args, stream: boolean, t: Target, property: string | null) {
  if (!stream) {
    const id = /^properties\/([1-9]\d{0,21})$/.exec(str(data.name))?.[1];
    return id ? { property: id, state: "created" as const } : null;
  }
  const web = data.webStreamData;
  if (!isRecord(web) || !str(data.name).startsWith("properties/" + property + "/dataStreams/") ||
      URL.parse(str(web.defaultUri))?.href !== t.site || !/^G-[A-Z0-9]+$/.test(str(web.measurementId))) return null;
  return { measurement_id: str(web.measurementId), state: "linked" as const };
}

const record = operation(function* (ctx: ToolCtx, t: Target, stream: boolean, claim: Receipt, outcome: Exit.Exit<Args, Failure>) {
  if (Exit.isFailure(outcome)) {
    const error = Cause.squash(outcome.cause);
    if (error instanceof HttpStatusError && [400, 401, 403, 404, 429].includes(error.status)) {
      if (stream) yield* advance(ctx, t, "streaming", { state: "created" });
      else yield* releaseCreation(ctx, t);
      return yield* Effect.fail(error);
    }
  }
  const change = Exit.isSuccess(outcome) ? confirmed(outcome.value, stream, t, claim.property) : null;
  const saved = yield* advance(ctx, t, claim.state, change ?? { state: "uncertain" });
  if (!change || !saved) return yield* fail(uncertain);
  return output(saved, stream, true);
});

const identify = operation(function* (ctx: ToolCtx, t: Target, row: Receipt | null, args: Args, stream: boolean) {
  const expected = stream ? row?.stream_external_id : row?.external_id;
  if (expected && !str(args.external_id).trim()) return yield* fail("Reuse the same external_id and settings." + retryLabel(expected));
  const external = textField(args.external_id, "Stable external_id", 180, true);
  const name = textField(args.display_name, "Display name", 100, true);
  const account = ctx.onboarding!.ga4!;
  const id = str(args.property_id).replace(/^properties\//, "");
  if (stream && (!row?.property || row.property !== id)) return yield* fail("Use the GA4 property created by this grant.");
  if (!stream && str(args.account_id).replace(/^accounts\//, "") !== account)
    return yield* fail("Use the Analytics account approved by the owner in sites.readiness.");
  const inputs = stream ? [id, t.site] : [account, str(args.time_zone).trim(), str(args.currency_code).trim().toUpperCase()];
  const signature = yield* sha256Hex(JSON.stringify([external, name, ...inputs]));
  const previous = stream ? row?.stream_request : row?.request;
  if (previous && previous !== signature) return yield* fail("This setup already has a different request. Reuse the same external_id and settings." +
    retryLabel(expected ?? null));
  return { signature, external };
});

export const analytics = operation(function* (ctx: ToolCtx, t: Target, row: Receipt | null, args: Args, stream: boolean) {
  const { signature, external } = yield* identify(ctx, t, row, args, stream);
  if (row?.state === "linked" || (!stream && row?.property)) return output(row, stream, false);
  if (stream ? row?.state !== "created" : row) return yield* fail(uncertain);
  const plan = yield* (stream ? planWebStream : planProperty)(ctx.env, args);
  if (plan.existing) return yield* fail("A matching GA4 resource already exists. Ask the owner to confirm its mapping. No link was added.");
  const claim = stream ? advance(ctx, t, "created", { state: "streaming", stream_request: signature, stream_external_id: external })
    : begin(ctx, t, signature, external);
  const result = yield* withReceipt(claim, plan.create, (reserved, outcome) => record(ctx, t, stream, reserved, outcome));
  if (!result) return yield* fail(uncertain);
  return result;
});
