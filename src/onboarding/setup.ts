import * as Effect from "effect/Effect";
import { operation, database, sha256Hex, fail, type Steps } from "../effects/program";
import { normalizePage } from "../pages/normalize";
import { savePages } from "../pages/records";
import type { ToolCtx } from "../registry";
import type { Args } from "../sites/store";
import { nowSec, OpError } from "../util";
import { insertPrompts } from "../visibility/prompts";
import { setupSites,type SetupSite,type SetupPlan,type SetupReceipt } from "./parse";

function authorize(ctx:ToolCtx) {
  if (ctx.grants || (ctx.mode && ctx.mode!=="direct"))
    throw new OpError("Only the owner or an unrestricted connection can review portfolio imports.");
}

export const planSetup = operation(function* (ctx:ToolCtx, args:Args): Steps<SetupPlan> {
  authorize(ctx);
  const sites=setupSites(args);
  const query=ctx.env.DB.prepare("SELECT site_url FROM sites WHERE site_url IN (SELECT value FROM json_each(?1))");
  const existing=yield* database(() => query.bind(JSON.stringify(sites.map(s=>s.site_url))).all<{site_url:string}>());
  const skip=existing.results.map(r=>r.site_url).sort();
  const create=sites.filter(s=>!skip.includes(s.site_url));
  const version=yield* sha256Hex(JSON.stringify({sites,skip}));
  return {create,skip,version,
    notice:"Only new hosts will be added. Check the full brief, public pages, questions and exact property IDs. Property coverage is unverified. Existing grants for these hosts or all websites may apply immediately. No providers are contacted."};
});

function additions(ctx:ToolCtx,site:SetupSite,now:number) {
  const {site_url,name,profile,properties,pages,questions}=site;
  const statements=[ctx.env.DB.prepare(
    `INSERT INTO sites (site_url,name,profile,properties,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?5)`
  ).bind(site_url,name,JSON.stringify(profile),JSON.stringify(properties),now)];
  if (pages.length) statements.push(savePages(ctx,site_url,pages.map(p=>normalizePage(p,site_url,now)),crypto.randomUUID(),now));
  if (questions.length) statements.push(insertPrompts(ctx,site_url,questions,now));
  return statements;
}

export const applySetup = operation(function* (ctx:ToolCtx, args:Args): Steps<SetupReceipt> {
  authorize(ctx);
  if (ctx.scope!=="write" || args.confirm!==true) return yield* fail("Confirm the reviewed sites and property mappings with write access.");
  const {version,confirm:_,...input}=args;
  const plan=yield* planSetup(ctx,input);
  if (version!==plan.version) return yield* fail("The plan changed. Preview the import again and check every website.");
  const now=nowSec();
  if (plan.create.length) {
    yield* Effect.mapError(database(() => ctx.env.DB.batch(plan.create.flatMap(s=>additions(ctx,s,now)))),
      () => new OpError("Could not confirm the batch. Preview again and verify which sites exist before retrying."));
  }
  return {created:plan.create.map(s=>s.site_url),skipped:plan.skip,
    next:"Verify each saved brief with sites.get_context and sites.readiness. Confirm property access separately before collecting a baseline."};
});
