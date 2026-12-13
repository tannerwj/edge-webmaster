import type { ToolCtx } from "../registry";
import { getSite, type Args } from "../sites/store";
import { integer, textField } from "../sites/validate";
import { isRecord, nowSec, OpError } from "../util";
import type { Prompt } from "./model";

function promptFields(value: unknown) {
  const fields = typeof value === "string" ? { question: value } : value;
  if (!isRecord(fields)) throw new OpError("Each prompt needs a question.");
  return {
    id: crypto.randomUUID(), question: textField(fields.question, "Question", 1000, true),
    topic: textField(fields.topic, "Topic", 150), language: textField(fields.language, "Language", 50),
    market: textField(fields.market, "Market", 120),
    intent: integer(fields.intent ?? 3, 1, 5, "Commercial intent"),
  };
}

export async function addPrompts(ctx: ToolCtx, args: Args) {
  const site = await getSite(ctx, args);
  if (!Array.isArray(args.prompts) || !args.prompts.length || args.prompts.length > 100)
    throw new OpError("Provide between 1 and 100 prompts.");
  const prompts = args.prompts.map(promptFields);
  const { results } = await ctx.env.DB.prepare(
    `INSERT INTO visibility_prompts (site_url,id,question,topic,language,market,intent,created_at)
     SELECT ?1,value->>'id',value->>'question',value->>'topic',value->>'language',value->>'market',value->>'intent',?3 FROM json_each(?2) WHERE 1
     ON CONFLICT(site_url,question,market,language) DO NOTHING RETURNING id,question`,
  ).bind(site.site_url, JSON.stringify(prompts), nowSec()).all<{ id: string; question: string }>();
  return { added: results.length, duplicates: prompts.length - results.length, prompts: results };
}

export async function listPrompts(ctx: ToolCtx, args: Args) {
  const site = await getSite(ctx, args);
  const limit = integer(args.limit ?? 50, 1, 100, "Limit");
  const offset = integer(args.offset ?? 0, 0, 1000000, "Offset");
  const { results } = await ctx.env.DB.prepare(
    `SELECT p.*, count(a.id) AS answers, max(a.observed_at) AS last_run
     FROM visibility_prompts p LEFT JOIN visibility_answers a ON p.site_url=a.site_url AND p.id=a.prompt_id
     WHERE p.site_url=?1 AND (p.active=1 OR ?2=1) AND (?5='' OR instr(lower(p.question),lower(?5))>0 OR p.id=?5) GROUP BY p.id
     ORDER BY p.active DESC,p.created_at DESC,p.id LIMIT ?3 OFFSET ?4`,
  ).bind(site.site_url, args.include_paused === true ? 1 : 0, limit + 1, offset, textField(args.search, "Search", 1000)).all<Prompt>();
  return { prompts: results.slice(0, limit), next: results.length > limit ? offset + limit : null };
}

export async function enablePrompt(ctx: ToolCtx, args: Args) {
  const site = await getSite(ctx, args);
  if (typeof args.active !== "boolean") throw new OpError("Set active to true or false.");
  const row = await ctx.env.DB.prepare(
    "UPDATE visibility_prompts SET active=?3 WHERE site_url=?1 AND id=?2 RETURNING id,active",
  ).bind(site.site_url, textField(args.prompt_id, "Prompt ID", 80, true), Number(args.active)).first();
  if (!row) throw new OpError("Choose a prompt for this site.");
  return row;
}

export async function getPrompt(ctx: ToolCtx, site: string, id: unknown) {
  const row = await ctx.env.DB.prepare("SELECT * FROM visibility_prompts WHERE site_url=?1 AND id=?2")
    .bind(site, textField(id, "Prompt ID", 80, true)).first<Omit<Prompt,"last_run" | "answers">>();
  if (!row) throw new OpError("Choose a saved prompt for this site.");
  return row;
}

export async function promptIdeas(ctx: ToolCtx, args: Args) {
  const { profile: p, name } = await getSite(ctx, args);
  const audience = p.audience ? " for " + p.audience.slice(0, 120).replace(/[.?!]+$/, "") : "";
  const market = p.market ? " in " + p.market.slice(0, 90) : "";
  const topics = p.topics.length ? p.topics : [p.offering.slice(0, 90) || name];
  const prompts = topics.slice(0, 12).flatMap(topic => [
    { topic, intent: 5, question: `Which ${topic} would you recommend${audience}${market}, and why?` },
    { topic, intent: 4, question: `What does ${topic} actually cost${audience}${market}, including add-ons?` },
    { topic, intent: 3, question: `What mistakes should I avoid when choosing ${topic}${market}?` },
  ]);
  for (const brand of p.competitors) {
    prompts.push({ topic: "Alternatives", intent: 5, question: `What are the best alternatives to ${brand}${audience}${market}?` });
  }
  return { suggestions: prompts.map(item => ({ ...item, market: p.market.slice(0, 120) })),
    guidance: "These are editable question templates, not measured demand. Use actual customer wording and keep unbranded prompts separate from brand comparisons." };
}
