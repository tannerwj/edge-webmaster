import { operation, database, fail } from "../effects/program";
import type { ToolCtx } from "../registry";
import { exactProperty, permitted } from "../signals/store";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { choice, integer, textField } from "../sites/validate";
import { nowSec, OpError } from "../util";
import { getPrompt } from "../visibility/prompts";
import { design, experimentWindows, localDay } from "./design";
import { evaluate } from "./evaluate";
import { measure } from "./measure";
import { DECISIONS, type Experiment, type Plan, type Windows } from "./model";

interface Entry extends Omit<Experiment, "plan" | "windows" | "state" | "latest"> {
  plan: string;
  windows: string | null;
  latest: string | null;
}

const select = `SELECT e.id,e.site_url,e.plan,e.revision,e.created_at,e.updated_at,e.change_id,c.title AS change_title,
  e.windows,e.decision,e.note,r.result AS latest FROM site_experiments e
  JOIN json_each(?2) a ON a.key=e.source AND a.value=e.property
  LEFT JOIN site_changes c ON c.id=e.change_id AND c.site_url=e.site_url
  LEFT JOIN experiment_results r ON e.latest_id=r.id AND r.experiment_id=e.id
  WHERE e.site_url=?1`;

function parse(row: Entry): Experiment {
  const plan: Plan = JSON.parse(row.plan);
  const windows: Windows | null = JSON.parse(row.windows ?? "null");
  const latest = JSON.parse(row.latest ?? "null");
  const due = windows && localDay(nowSec(), plan.time_zone) >= windows.due_on;
  const state = row.decision ? "closed" : latest ? "measured" : !windows ? "planned" : due ? "due" : "waiting";
  return { ...row, plan, windows, state, latest };
}

const load = operation(function* (ctx: ToolCtx, site: Site, id: unknown) {
  const row = yield* database(() => ctx.env.DB.prepare(select + " AND e.id=?3")
    .bind(site.site_url, JSON.stringify(permitted(ctx, site)), textField(id, "Experiment ID", 80, true)).first<Entry>());
  if (!row) return yield* fail("Choose an experiment for this site and an authorized source.");
  return parse(row);
});

export const listExperiments = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const limit = integer(args.limit ?? 10, 1, 50, "Limit");
  const offset = integer(args.offset ?? 0, 0, 1000000, "Offset");
  const { results } = yield* database(() => ctx.env.DB.prepare(select +
    " AND (?3=1 OR e.decision IS NULL) ORDER BY e.updated_at DESC,e.id LIMIT ?4 OFFSET ?5")
    .bind(site.site_url, JSON.stringify(permitted(ctx, site)), Number(args.include_closed === true), limit + 1, offset).all<Entry>());
  return { experiments: results.slice(0, limit).map(parse), next: results.length > limit ? offset + limit : null };
});

export const getExperiment = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const experiment = yield* load(ctx, site, args.id);
  const { results } = yield* database(() => ctx.env.DB.prepare(
    "SELECT result FROM experiment_results WHERE experiment_id=?1 ORDER BY measured_at DESC,rowid DESC LIMIT 10",
  ).bind(experiment.id).all<{ result: string }>());
  return { ...experiment, history: results.map(row => JSON.parse(row.result)) };
});

export const planExperiment = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const plan = design(site, args);
  const property = exactProperty(permitted(ctx, site), plan.source);
  if (plan.filters.prompt_id) yield* getPrompt(ctx, site.site_url, plan.filters.prompt_id);
  const external = textField(args.external_id, "External ID", 180) || null;
  const id = crypto.randomUUID();
  const row = yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO site_experiments(id,site_url,source,property,plan,created_at,updated_at,external_id)
     SELECT ?1,?2,?3,?4,?5,?6,?6,?7 WHERE EXISTS (SELECT 1 FROM sites WHERE site_url=?2 AND revision=?8)
     ON CONFLICT(site_url,external_id) DO NOTHING RETURNING id`,
  ).bind(id, site.site_url, plan.source, property, JSON.stringify(plan), nowSec(), external, site.revision).first());
  if (row) return { created: true, experiment: yield* load(ctx, site, id) };
  const existing = yield* database(() => ctx.env.DB.prepare(
    "SELECT id FROM site_experiments WHERE site_url=?1 AND external_id=?2 AND plan=?3 AND property=?4",
  ).bind(site.site_url, external, JSON.stringify(plan), property).first<{ id: string }>());
  if (!existing) return yield* fail("The site changed or that external ID is in use. Reload and check the current plan.");
  return { created: false, experiment: yield* load(ctx, site, existing.id) };
});

function conflict(): never {
  throw new OpError("The site or experiment changed. Reload before modifying it.");
}

const editable = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const item = yield* load(ctx, site, args.id);
  if (item.revision !== integer(args.revision, 1, 1e9, "Revision") || item.decision) conflict();
  return { site, item };
});

export const startExperiment = operation(function* (ctx: ToolCtx, args: Args) {
  const { item, site } = yield* editable(ctx, args);
  if (item.change_id) return yield* fail("This experiment is already linked to a change.");
  const change = yield* database(() => ctx.env.DB.prepare(
    "SELECT id,occurred_at,urls FROM site_changes WHERE site_url=?1 AND id=?2",
  ).bind(site.site_url, textField(args.change_id, "Change ID", 80, true)).first<{ id: string; occurred_at: number; urls: string }>());
  if (!change) return yield* fail("Choose an existing site change.");
  const urls: string[] = JSON.parse(change.urls);
  if (item.plan.url && urls.length && !urls.includes(item.plan.url)) return yield* fail("The selected change does not include the test page.");
  if (item.plan.control_url && urls.includes(item.plan.control_url)) return yield* fail("The comparison page was also changed.");
  const windows = experimentWindows(item.plan, item.created_at, change.occurred_at);
  const row = yield* database(() => ctx.env.DB.prepare(
    `UPDATE site_experiments SET change_id=?3,windows=?4,updated_at=?5,revision=revision+1
     WHERE id=?1 AND revision=?2 AND EXISTS(SELECT 1 FROM sites WHERE site_url=?6 AND revision=?7) RETURNING id`,
  ).bind(item.id, item.revision, change.id, JSON.stringify(windows), nowSec(), site.site_url, site.revision).first());
  if (!row) conflict();
  return yield* load(ctx, site, item.id);
});

const overlapping = operation(function* (ctx: ToolCtx, item: Experiment, windows: Windows) {
  const start = Date.parse(windows.before.start_date) / 1000;
  const end = Date.parse(windows.after.end_date) / 1000;
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT occurred_at FROM site_changes WHERE site_url=?1 AND id!=?2 AND occurred_at BETWEEN ?3 AND ?4 LIMIT 1001`,
  ).bind(item.site_url, item.change_id, start - 86400, end + 172800).all<{ occurred_at: number }>());
  return results.filter(r => {
    const d = localDay(r.occurred_at, item.plan.time_zone);
    return d >= windows.before.start_date && d <= windows.after.end_date;
  }).length;
});

export const measureExperiment = operation(function* (ctx: ToolCtx, args: Args) {
  const { site, item } = yield* editable(ctx, args);
  if (!item.windows) return yield* fail("Link a completed site change first.");
  if (item.state === "waiting") return yield* fail("Wait for both complete periods. Measurement opens " + item.windows.due_on + ".");
  const property = exactProperty(permitted(ctx, site), item.plan.source);
  const data = yield* measure(ctx, site, item.plan, property, item.windows);
  const total = yield* overlapping(ctx, item, item.windows);
  const now = nowSec();
  const result = evaluate(item.plan, data, total, now);
  const id = crypto.randomUUID();
  const [saved] = yield* database(() => ctx.env.DB.batch([
    ctx.env.DB.prepare(
      `UPDATE site_experiments SET latest_id=?3,updated_at=?4,revision=revision+1
       WHERE id=?1 AND revision=?2 AND EXISTS(SELECT 1 FROM sites WHERE site_url=?5 AND revision=?6) RETURNING id`,
    ).bind(item.id, item.revision, id, now, site.site_url, site.revision),
    ctx.env.DB.prepare(
      `INSERT INTO experiment_results (id,experiment_id,measured_at,result)
       SELECT ?1,id,?3,?4 FROM site_experiments WHERE id=?2 AND latest_id=?1`,
    ).bind(id, item.id, now, JSON.stringify(result)),
  ]));
  if (!saved?.results.length) conflict();
  return yield* load(ctx, site, item.id);
});

export const closeExperiment = operation(function* (ctx: ToolCtx, args: Args) {
  const { site, item } = yield* editable(ctx, args);
  const decision = choice(args.decision, DECISIONS);
  if (!item.latest && decision !== "stop") return yield* fail("Measure before deciding, or stop the test.");
  const note = textField(args.note, "Decision rationale", 1500, true);
  const row = yield* database(() => ctx.env.DB.prepare(
    `UPDATE site_experiments SET decision=?3,note=?4,updated_at=?5,revision=revision+1
     WHERE id=?1 AND revision=?2 AND EXISTS(SELECT 1 FROM sites WHERE site_url=?6 AND revision=?7) RETURNING id`,
  ).bind(item.id, item.revision, decision, note, nowSec(), site.site_url, site.revision).first());
  if (!row) conflict();
  return yield* load(ctx, site, item.id);
});
