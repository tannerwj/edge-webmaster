import * as Effect from "effect/Effect";
import { withGoogleSession } from "../google";
import { operation, database, fail } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, integer, listField, sitePage } from "../sites/validate";
import { providerReader } from "../signals/collect";
import { nowSec, OpError } from "../util";
import { bingCheck, googleCheck } from "./inspection";
import { INSPECTORS, type Inspector, type Inspection } from "./model";

function authorized(site: Site, provider: Inspector) {
  const property = site.properties[provider];
  if (!property) throw new OpError("Link the requested property and check the provider grant.");
  return property;
}

const fetchInspection = operation(function* (ctx: ToolCtx, provider: Inspector, property: string, url: string) {
  if (provider === "gsc") {
    if (!property.startsWith("sc-domain:") && !url.startsWith(property))
      return yield* fail("The URL is outside the linked Search Console prefix.");
    const read = providerReader(ctx, "search", property);
    return googleCheck(yield* read("inspect_url", { url }), url, nowSec());
  }
  const read = providerReader(ctx, "bing", property);
  return bingCheck(yield* read("get_url_info", { url }), url, nowSec());
});

const saveCheck = operation(function* (ctx: ToolCtx, site: Site, property: string, item: Inspection) {
  const result = yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO site_page_checks (site_url,url,provider,property,day,inspected_at,detail)
     SELECT ?1,?2,?3,?4,date(?5,'unixepoch'),?5,?6 WHERE EXISTS
       (SELECT 1 FROM sites WHERE site_url=?1 AND revision=?7)
     ON CONFLICT(site_url,provider,property,url,day) DO UPDATE SET
       inspected_at=excluded.inspected_at,detail=excluded.detail RETURNING day`,
  ).bind(site.site_url, item.url, item.provider, property, item.inspected_at, JSON.stringify(item), site.revision).first());
  if (!result) return yield* fail("The site changed during inspection. Reload its properties.");
});

const inspectOne = operation(function* (ctx: ToolCtx, site: Site, provider: Inspector, property: string, url: string) {
  const check = yield* fetchInspection(ctx, provider, property, url);
  yield* saveCheck(ctx, site, property, check);
  return check;
});

export const inspectPages = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const urls = [...new Set(listField(args.urls, "URLs", 5, 2048).map(url => sitePage(url, site.site_url)))];
  const selected = listField(args.providers, "providers", 2, 10).map(v => choice(v, INSPECTORS));
  if (!urls.length || !selected.length) return yield* fail("Choose at least one URL and one inspection provider.");
  const targets = selected.map(provider => ({ provider, property: authorized(site, provider) }));
  const jobs = urls.flatMap(url => targets.map(target => ({ url, ...target })));
  // Stay sequential. A quota-limited inspection must never be repeated automatically.
  const inspections = Effect.forEach(jobs, ({ url, provider, property }) =>
    Effect.match(inspectOne(ctx, site, provider, property, url), {
      onSuccess: check => ({ url, provider, check }),
      onFailure: error => {
        const message = error instanceof OpError ? error.message : "The inspection could not be saved. Check your connection.";
        return { url, provider, error: message.slice(0, 300) };
      },
    }));
  const results = yield* withGoogleSession(ctx.env, inspections);
  return { results };
});

interface Row { detail: string }
const extract = (r: Row): Inspection => JSON.parse(r.detail);

export const inspectionHistory = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const url = sitePage(args.url, site.site_url);
  const provider = choice(args.provider, INSPECTORS);
  const property = authorized(site, provider);
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT detail FROM site_page_checks WHERE site_url=?1 AND url=?2 AND provider=?3 AND property=?4
     ORDER BY day DESC LIMIT ?5`,
  ).bind(site.site_url, url, provider, property, integer(args.limit ?? 15, 1, 90, "Limit")).all<Row>());
  return { history: results.map(extract) };
});

export const latestChecks = operation(function* (ctx: ToolCtx, site: Site, exact: string = "") {
  const access = INSPECTORS.flatMap(provider => site.properties[provider] ? [{ provider, property: site.properties[provider] }] : []);
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT c.detail FROM json_each(?2) a JOIN site_page_checks c
       ON c.site_url=?1 AND c.provider=a.value->>'provider' AND c.property=a.value->>'property'
     WHERE (?3='' OR c.url=?3) AND NOT EXISTS (SELECT 1 FROM site_page_checks newer
       WHERE newer.site_url=c.site_url AND newer.provider=c.provider AND newer.property=c.property
         AND newer.url=c.url AND newer.day>c.day)
     ORDER BY c.inspected_at DESC LIMIT 501`,
  ).bind(site.site_url, JSON.stringify(access), exact).all<Row>());
  return { rows: results.slice(0, 500).map(extract), limited: results.length > 500 };
});
