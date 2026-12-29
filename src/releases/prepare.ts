import * as Effect from "effect/Effect";
import { operation, database, fail } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getChange, getSite, type Args } from "../sites/store";
import { choice, integer, textField } from "../sites/validate";
import { nowSec, OpError } from "../util";
import { normalizeManifest } from "./input";
import { inspectRelease } from "./inspect";
import { STAGES, type Expected, type Manifest, type Release } from "./model";
import { pagination, saved, view } from "./read";
import { summarize } from "./summary";

const expected = operation(function* (ctx: ToolCtx, site: string, input: Manifest) {
  const urls = input.pages.map(p => p.url);
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT url,expectation,canonical,intent,revision FROM site_pages WHERE site_url=?1 AND
       (url IN (SELECT value FROM json_each(?2)) OR (?3 AND expectation='index' AND substr(url,1,length(?4))=?4
       AND url NOT GLOB '*[?#]*' AND length(url)<=600)) LIMIT 501`,
  ).bind(site, JSON.stringify(urls), Number(input.complete), input.prefix).all<Expected>());
  if (results.length > 500) return yield* fail("Over 500 inventory records in scope. Use a narrower directory prefix or send a partial sample.");
  return results;
});

export function request(site: Site, args: Args) {
  pagination(args);
  const manifest = normalizeManifest(site.site_url, args);
  const stage = choice(args.stage ?? "preview", STAGES);
  const observed_at = integer(args.observed_at ?? nowSec(), 1, nowSec() + 300, "Observation time");
  const label = textField(args.label, "Release label", 160) || "Release check";
  const baseline_id = textField(args.baseline_id, "Baseline check ID", 80);
  const change_id = textField(args.change_id, "Change ID", 80);
  if (stage !== "live" && change_id) throw new OpError("Only a live check can reference a completed change.");
  return { manifest, stage, observed_at, label, baseline_id, change_id };
}

export type Request = ReturnType<typeof request>;

const baseline = operation(function* (ctx: ToolCtx, site: string, data: Request) {
  if (!data.baseline_id) return [];
  const prior = yield* saved(ctx, site, data.baseline_id);
  if (prior.check.observed_at > data.observed_at) return yield* fail("The baseline must predate the new observations.");
  return prior.pages;
});

const verifyChange = operation(function* (ctx: ToolCtx, site: string, data: Request, urls: Set<string>) {
  if (!data.change_id) return;
  const change = yield* getChange(ctx, { site_url: site, id: data.change_id });
  if (change.occurred_at > data.observed_at) return yield* fail("A live check must follow its recorded deployment.");
  if (change.urls.length && !change.urls.some(url => urls.has(url))) return yield* fail("The check must cover a URL on the recorded change.");
});

export const prepare = operation(function* (ctx: ToolCtx, site: Site, data: Request) {
  const { manifest, ...meta } = data;
  const [inventory, prior] = yield* Effect.all([expected(ctx, site.site_url, manifest), baseline(ctx, site.site_url, data)], { concurrency: 4 });
  const pages = inspectRelease(site.site_url, manifest, inventory, prior);
  yield* verifyChange(ctx, site.site_url, data, new Set(pages.map(p => p.url)));
  const check: Release = { id: "", site_url: site.site_url, external_id: "", created_at: 0,
    ...meta, prefix: manifest.prefix, complete: manifest.complete, ...summarize(pages, prior.length) };
  return { check, pages };
});

export const preview = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const { check, pages } = yield* prepare(ctx, site, request(site, args));
  return yield* view(ctx, site, check, pages, args);
});
