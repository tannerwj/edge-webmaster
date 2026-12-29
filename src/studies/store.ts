import { operation, database, fail, type Steps } from "../effects/program";
import type { ToolCtx } from "../registry";
import { getSite, type Args } from "../sites/store";
import { integer, textField } from "../sites/validate";
import { nowSec } from "../util";
import { brandList, brandKey } from "../visibility/brands";
import { studyRange, studySpec } from "./design";
import type { Question, Study, StudyPreview } from "./model";

interface Entry { id: string; created_at: number; site_url: string; spec: string }
function parse({ spec, ...record }: Entry): Study {
  return { ...record, ...JSON.parse(spec) };
}

export const createStudy = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const spec = studySpec(site, args);
  const serialized = JSON.stringify(spec);
  const external = textField(args.external_id, "External ID", 180) || null;
  const id = crypto.randomUUID();
  const entry = yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO visibility_studies(site_url,id,spec,created_at,external_id)
     SELECT ?1,?2,?3,?4,?5 WHERE EXISTS(SELECT 1 FROM sites WHERE site_url=?1 AND revision=?6)
     AND (SELECT count(*) FROM visibility_prompts WHERE site_url=?1 AND active=1
         AND id IN (SELECT value FROM json_each(?7)))=?8
     ON CONFLICT(site_url,external_id) DO NOTHING RETURNING site_url,id,spec,created_at`,
  ).bind(site.site_url, id, serialized, nowSec(), external, site.revision, JSON.stringify(spec.prompt_ids), spec.prompt_ids.length).first<Entry>());
  if (entry) return { created: true, study: parse(entry) };
  const old = yield* database(() => ctx.env.DB.prepare(
    "SELECT site_url,id,spec,created_at FROM visibility_studies WHERE site_url=?1 AND external_id=?2 AND spec=?3",
  ).bind(site.site_url, external, serialized).first<Entry>());
  if (!old) return yield* fail("Check for active questions on this site, an unused external ID and the latest profile.");
  return { created: false, study: parse(old) };
});

export const listStudies = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const limit = integer(args.limit ?? 10, 1, 20, "Limit");
  const offset = integer(args.offset ?? 0, 0, 1000000, "Offset");
  const { results } = yield* database(() => ctx.env.DB.prepare(
    "SELECT site_url,id,spec,created_at FROM visibility_studies WHERE site_url=?1 ORDER BY created_at DESC,id LIMIT ?2 OFFSET ?3",
  ).bind(site.site_url, limit + 1, offset).all<Entry>());
  return { studies: results.slice(0, limit).map(parse), next: results.length > limit ? offset + limit : null };
});

export const loadStudy = operation(function* (ctx: ToolCtx, args: Args): Steps<StudyPreview> {
  const site = yield* getSite(ctx, args);
  const row = yield* database(() => ctx.env.DB.prepare("SELECT site_url,id,spec,created_at FROM visibility_studies WHERE site_url=?1 AND id=?2")
    .bind(site.site_url, textField(args.study_id, "Study ID", 80, true)).first<Entry>());
  if (!row) return yield* fail("Choose an existing study for this site.");
  const study = parse(row);
  const dates = studyRange(args, new Date().toISOString().slice(0, 10));
  const profile_changed = (yield* brandKey(study)) !== (yield* brandKey(brandList(site)));
  return { study, dates, profile_changed };
});

export const questions = operation(function* (ctx: ToolCtx, study: Study) {
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT id,question,market,language,topic,active,intent FROM visibility_prompts
     WHERE site_url=?1 AND id IN (SELECT value FROM json_each(?2)) ORDER BY intent DESC,question,id`,
  ).bind(study.site_url, JSON.stringify(study.prompt_ids)).all<Question>());
  return results;
});
