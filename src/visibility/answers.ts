import type { ToolCtx } from "../registry";
import type { Site } from "../sites/model";
import { getSite, type Args } from "../sites/store";
import { integer, listField, textField } from "../sites/validate";
import { isRecord, nowSec, OpError, sha256Hex } from "../util";
import { brandList, brandKey } from "./brands";
import { additionalNames, extractCitations, mentions, reviewFor } from "./extract";
import type { Answer, Observation } from "./model";

interface Entry extends Omit<Answer, "citations" | "searches" | "followups" | "mentions" | "review"> {
  citations: string;
  searches: string;
  followups: string;
  mentions: string;
  review: string | null;
  classification: string | null;
}

function parse({ classification, ...row }: Entry, signature: string): Answer {
  return {
    ...row, needs_recheck: classification !== signature, citations: JSON.parse(row.citations), searches: JSON.parse(row.searches), followups: JSON.parse(row.followups),
    mentions: JSON.parse(row.mentions), review: JSON.parse(row.review ?? "null"),
  };
}

function classificationFor(site: Site, answer: string, input: unknown) {
  const others = additionalNames(site, answer, isRecord(input) ? input.additional_brands : undefined);
  const brands = [...mentions(site, answer), ...others];
  const review = reviewFor(input, answer, brands, site.profile.facts);
  if (others.length) review.additional_brands = others;
  return { brands, review };
}

function answerData(site: Site, fields: Args) {
  const answer = textField(fields.answer, "Answer", 20000, true);
  const { brands, review } = fields.review == null ? { brands: mentions(site, answer), review: null }
    : classificationFor(site, answer, fields.review);
  const data = {
    citations: extractCitations(answer, fields.citations),
    searches: listField(fields.searches, "searches", 30, 400),
    followups: listField(fields.followups, "follow-up questions", 20, 400),
    mentions: brands, review,
  };
  if (JSON.stringify(data).length > 24000) throw new OpError("The answer metadata exceeds 24,000 characters.");
  return {
    prompt_id: textField(fields.prompt_id, "Prompt ID", 80, true),
    engine: textField(fields.engine, "Engine", 80, true),
    model: textField(fields.model, "Model", 100),
    external_id: textField(fields.external_id, "External ID", 180) || null,
    observed_at: fields.observed_at === undefined ? null : integer(fields.observed_at, 1, nowSec() + 300, "Observation time"),
    answer, ...data,
  };
}

async function prepare(site: Site, input: unknown, channel: string) {
  if (!isRecord(input)) throw new OpError("Each answer must be an object.");
  const data = answerData(site, input);
  const fingerprint = await sha256Hex(JSON.stringify([channel, data]));
  return { ...data, id: crypto.randomUUID(), channel, fingerprint };
}

type Prepared = Awaited<ReturnType<typeof prepare>>;

async function checkBatch(ctx: ToolCtx, site: Site, batch: Prepared[]) {
  const external = batch.flatMap(row => row.external_id ? [row.external_id] : []);
  if (new Set(external).size !== external.length) throw new OpError("Use unique external IDs within a batch.");
  const { results } = await ctx.env.DB.prepare(
    "SELECT id FROM visibility_prompts WHERE site_url=?1 AND id IN (SELECT value FROM json_each(?2))",
  ).bind(site.site_url, JSON.stringify(batch.map(row => row.prompt_id))).all<{ id: string }>();
  const allowed = new Set(results.map(r => r.id));
  if (!batch.every(row => allowed.has(row.prompt_id))) throw new OpError("Choose prompts saved for this site.");
  if (!external.length) return;
  const existing = await ctx.env.DB.prepare(
    "SELECT external_id,fingerprint FROM visibility_answers WHERE site_url=?1 AND external_id IN (SELECT value FROM json_each(?2))",
  ).bind(site.site_url, JSON.stringify(external)).all<{ external_id: string; fingerprint: string }>();
  for (const item of existing.results) {
    if (batch.find(row => row.external_id === item.external_id)?.fingerprint !== item.fingerprint)
      throw new OpError("An external ID already belongs to a different observation.");
  }
}

function insert(ctx: ToolCtx, site: Site, a: Prepared, classification: string) {
  const time = nowSec();
  return ctx.env.DB.prepare(
    `INSERT INTO visibility_answers
       (id,site_url,prompt_id,channel,engine,model,observed_at,created_at,answer,citations,searches,followups,mentions,review,external_id,fingerprint,classification)
     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)
     ON CONFLICT(site_url,external_id) DO NOTHING RETURNING id`,
  ).bind(a.id, site.site_url, a.prompt_id, a.channel, a.engine, a.model, a.observed_at ?? time, time,
    a.answer, JSON.stringify(a.citations), JSON.stringify(a.searches), JSON.stringify(a.followups),
    JSON.stringify(a.mentions), a.review ? JSON.stringify(a.review) : null, a.external_id, a.fingerprint, classification);
}

export async function saveAnswers(ctx: ToolCtx, site: Site, inputs: unknown[], channel: "import" | "api") {
  if (!inputs.length || inputs.length > 25) throw new OpError("Import between 1 and 25 answers per batch.");
  const batch = await Promise.all(inputs.map(input => prepare(site, input, channel)));
  await checkBatch(ctx, site, batch);
  const classification = await brandKey(brandList(site));
  const results = await ctx.env.DB.batch<{ id: string }>(batch.map(a => insert(ctx, site, a, classification)));
  const ids = results.flatMap(r => r.results.map(row => row.id));
  return { created: ids.length, duplicates: inputs.length - ids.length, ids };
}

export async function recordAnswers(ctx: ToolCtx, args: Args) {
  const site = await getSite(ctx, args);
  if (!Array.isArray(args.answers)) throw new OpError("Provide an answers array.");
  return saveAnswers(ctx, site, args.answers, "import");
}

const fromPrompts = "FROM visibility_answers a JOIN visibility_prompts p ON a.site_url=p.site_url AND a.prompt_id=p.id";
const columns = `a.id,a.prompt_id,a.engine,a.model,a.channel,a.observed_at,a.citations,a.searches,a.followups,
  a.mentions,a.review,a.revision,a.classification,p.question,p.topic,p.market,p.language,p.intent`;

export async function getAnswer(ctx: ToolCtx, args: Args) {
  const site = await getSite(ctx, args);
  return loadAnswer(ctx, site, args.id);
}

async function loadAnswer(ctx: ToolCtx, site: Site, id: unknown) {
  const row = await ctx.env.DB.prepare("SELECT " + columns + ",a.answer " + fromPrompts + " WHERE a.site_url=?1 AND a.id=?2")
    .bind(site.site_url, textField(id, "Answer ID", 80, true)).first<Entry>();
  if (!row) throw new OpError("Choose an answer saved for this site.");
  return parse(row,await brandKey(brandList(site)));
}

export async function reviewAnswer(ctx: ToolCtx, args: Args) {
  const site = await getSite(ctx, args);
  const saved = await loadAnswer(ctx, site, args.id);
  const revision = integer(args.revision, 0, Number.MAX_SAFE_INTEGER, "Revision");
  const { brands, review } = classificationFor(site, saved.answer, args.review);
  if (JSON.stringify(review).length > 18000) throw new OpError("Shorten this review to 18,000 characters.");
  const result = await ctx.env.DB.prepare(
    "UPDATE visibility_answers SET review=?3, mentions=?4,classification=?6,revision=revision+1 WHERE site_url=?1 AND id=?2 AND revision=?5 AND EXISTS(SELECT 1 FROM sites WHERE site_url=?1 AND revision=?7) RETURNING id,revision",
  ).bind(site.site_url, saved.id, JSON.stringify(review), JSON.stringify(brands), revision, await brandKey(brandList(site)), site.revision).first();
  if (!result) throw new OpError("The site or answer changed. Reload and retry.");
  return result;
}

export function selection(site: Site, args: Args, signature: string, activeIntent?: number) {
  const since = integer(args.since ?? 0, 0, Number.MAX_SAFE_INTEGER, "Start time");
  const until = integer(args.until ?? Number.MAX_SAFE_INTEGER, since + 1, Number.MAX_SAFE_INTEGER, "End time");
  const where = ["a.site_url=?", "a.observed_at>=?", "a.observed_at<?"];
  const params: (string | number)[] = [site.site_url, since, until];
  const filters = { prompt_id: "a.prompt_id", market: "p.market", language: "p.language", topic: "p.topic", engine: "a.engine", model: "a.model", channel: "a.channel" };
  for (const [field, column] of Object.entries(filters)) {
    const value = textField(args[field], field, 150);
    if (!value) continue;
    where.push(column + "=?");
    params.push(value);
  }
  if (activeIntent) {
    where.push("p.active=1 AND p.intent>=?");
    params.push(activeIntent);
  }
  if (args.unreviewed === true) {
    where.push("(a.review IS NULL OR a.classification IS NOT ?)");
    params.push(signature);
  }
  return { params, fromPrompts, clause: " WHERE " + where.join(" AND ") + " ORDER BY a.observed_at DESC,a.id LIMIT ? OFFSET ?" };
}

async function loadPage(ctx: ToolCtx, site: Site, args: Args, limit: number, offset: number) {
  const signature = await brandKey(brandList(site));
  const { params, clause } = selection(site, args,signature);
  const { results } = await ctx.env.DB.prepare("SELECT " + columns + " " + fromPrompts + clause)
    .bind(...params, limit + 1, offset).all<Entry>();
  const rows: Observation[] = results.slice(0, limit).map(row=>parse(row,signature));
  return { rows, next: results.length > limit ? offset + limit : null };
}

export async function observations(ctx: ToolCtx, site: Site, args: Args) {
  const { rows:all,next } = await loadPage(ctx,site,args,500,0);
  const rows = all.filter(row=>!row.needs_recheck);
  return { rows,next,recheck:all.length-rows.length };
}

export async function listAnswers(ctx: ToolCtx, args: Args) {
  const site = await getSite(ctx, args);
  const limit = integer(args.limit ?? 15, 1, 100, "Limit");
  const offset = integer(args.offset ?? 0, 0, 1000000, "Offset");
  const { rows, next } = await loadPage(ctx, site, args, limit, offset);
  return { answers: rows.map(a => ({
    id: a.id, prompt_id: a.prompt_id, question: a.question, channel: a.channel, engine: a.engine, model: a.model,
    observed_at: a.observed_at, mentions: a.mentions, citations: a.citations.length, needs_recheck:a.needs_recheck,
    recommendations: a.needs_recheck ? null : a.review?.recommendations ?? null,
    revision: a.revision, fact_issues: a.review?.fact_issues.length ?? null,
  })), next };
}

export async function visibilityFilters(ctx: ToolCtx, args: Args) {
  const { site_url } = await getSite(ctx, args);
  const columns = ["a.engine", "a.model", "p.market", "p.topic", "p.language", "a.channel"];
  const batches = await ctx.env.DB.batch<{ name: string }>(columns.map(column => ctx.env.DB.prepare(
    `SELECT ${column} AS name ${fromPrompts} WHERE a.site_url=?1 AND ${column}<>''
     GROUP BY ${column} ORDER BY count(*) DESC, name LIMIT 100`,
  ).bind(site_url)));
  return Object.fromEntries(columns.map((name, i) => [name.slice(2), batches[i]!.results.map(row => row.name)]));
}
