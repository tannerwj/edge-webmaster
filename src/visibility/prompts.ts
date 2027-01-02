import { operation, database, fail } from "../effects/program";
import type { ToolCtx } from "../registry";
import { getSite, type Args } from "../sites/store";
import { QUESTION_STYLES, type Profile } from "../sites/model";
import { choice, integer, listField, textField } from "../sites/validate";
import { nowSec } from "../util";
import { promptFields } from "./prompt-fields";
import type { Prompt } from "./model";

export function insertPrompts(ctx:ToolCtx, site:string, prompts:ReturnType<typeof promptFields>[], now:number) {
  return ctx.env.DB.prepare(
    `INSERT INTO visibility_prompts (site_url,id,question,topic,language,market,intent,created_at)
     SELECT ?1,value->>'id',value->>'question',value->>'topic',value->>'language',value->>'market',value->>'intent',?3 FROM json_each(?2) WHERE 1
     ON CONFLICT(site_url,question,market,language) DO NOTHING RETURNING id,question`,
  ).bind(site, JSON.stringify(prompts.map(p=>({ ...p, id:crypto.randomUUID() }))), now);
}

export const addPrompts = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  if (!Array.isArray(args.prompts) || !args.prompts.length || args.prompts.length > 100)
    return yield* fail("Provide between 1 and 100 prompts.");
  const prompts = args.prompts.map(promptFields);
  const { results } = yield* database(() => insertPrompts(ctx,site.site_url,prompts,nowSec()).all<{ id: string; question: string }>());
  return { added: results.length, duplicates: prompts.length - results.length, prompts: results };
});

export const listPrompts = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const limit = integer(args.limit ?? 50, 1, 100, "Limit");
  const offset = integer(args.offset ?? 0, 0, 1000000, "Offset");
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT p.*, count(a.id) AS answers, max(a.observed_at) AS last_run
     FROM visibility_prompts p LEFT JOIN visibility_answers a ON p.site_url=a.site_url AND p.id=a.prompt_id
     WHERE p.site_url=?1 AND (p.active=1 OR ?2=1) AND (?5='' OR instr(lower(p.question),lower(?5))>0 OR p.id=?5) GROUP BY p.id
     ORDER BY p.active DESC,p.created_at DESC,p.id LIMIT ?3 OFFSET ?4`,
  ).bind(site.site_url, args.include_paused === true ? 1 : 0, limit + 1, offset, textField(args.search, "Search", 1000)).all<Prompt>());
  return { prompts: results.slice(0, limit), next: results.length > limit ? offset + limit : null };
});

export const enablePrompt = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  if (typeof args.active !== "boolean") return yield* fail("Set active to true or false.");
  const row = yield* database(() => ctx.env.DB.prepare(
    "UPDATE visibility_prompts SET active=?3 WHERE site_url=?1 AND id=?2 RETURNING id,active",
  ).bind(site.site_url, textField(args.prompt_id, "Prompt ID", 80, true), Number(args.active)).first());
  if (!row) return yield* fail("Choose a prompt for this site.");
  return row;
});

export const getPrompt = operation(function* (ctx: ToolCtx, site: string, id: unknown) {
  const row = yield* database(() => ctx.env.DB.prepare("SELECT * FROM visibility_prompts WHERE site_url=?1 AND id=?2")
    .bind(site, textField(id, "Prompt ID", 80, true)).first<Omit<Prompt,"last_run" | "answers">>());
  if (!row) return yield* fail("Choose a saved prompt for this site.");
  return row;
});

function commerceIdeas(p: Profile, topics: string[], market: string) {
  const audience = p.audience ? " for " + p.audience.slice(0, 120).replace(/[.?!]+$/, "") : "";
  const prompts = topics.slice(0, 12).flatMap(topic => [
    { topic, intent: 5, question: `Which ${topic} would you recommend${audience}${market}, and why?` },
    { topic, intent: 4, question: `What does ${topic} actually cost${audience}${market}, including add-ons?` },
    { topic, intent: 3, question: `What mistakes should I avoid when choosing ${topic}${market}?` },
  ]);
  for (const brand of p.competitors) {
    prompts.push({ topic: "Alternatives", intent: 5, question: `What are the best alternatives to ${brand}${audience}${market}?` });
  }
  return prompts;
}

function aboutTitle(topic: string, market: string) {
  return [
    { topic, intent: 1, question: `What is ${topic} based on?` },
    { topic, intent: 2, question: `When does ${topic} release${market}?` },
    { topic, intent: 3, question: `Where can I watch ${topic}${market}?` },
    { topic, intent: 3, question: `Where can I read the original story behind ${topic}?` },
  ];
}

function mediaIdeas(topics: string[], titles: string[], market: string, year: number) {
  const category = /\b(adaptations|films|movies|shows|series|novels|books|releases|remakes|dramas|thrillers|documentaries|comics|games)\b/i;
  const search = /^(?:where|when|how|what|which|who|why)\b|\b(?:calendar|schedule|guide|dates?)\b/i;
  const groups = topics.filter(t => !titles.includes(t) && category.test(t) && !search.test(t));
  const names = titles.length ? titles : topics.filter(t => !groups.includes(t) && !search.test(t));
  const ideas = names.slice(0, 8).map((title, index) => aboutTitle(title, market)[index % 4]!);
  for (const topic of groups.slice(0, 3)) {
    const group = topic.replace(/^(?:upcoming|new|latest)\s+/i, "");
    const question = `What ${group} are coming out in ${year}?`;
    if (!ideas.some(item => item.question === question)) ideas.push({ topic, intent: 2, question });
  }
  if (names.length === 1) ideas.push(...aboutTitle(names[0]!, market).slice(1));
  if (!ideas.length) ideas.push({ topic: topics[0]!, intent: 2, question: `What new releases can I watch in ${year}${market}?` });
  return ideas.slice(0, 10);
}

function locationPhrase(market: string) {
  const place = market.replace(/,\s*(?:English|French|Spanish|German|Italian|Portuguese|Japanese|Chinese)(?:\s*\([^)]*\))?$/i, "").trim().slice(0, 90);
  if (!place) return "";
  return (/^(?:United States(?: of America)?|United Kingdom|US|USA|UK|Netherlands|Philippines)$/i.test(place) ? " in the " : " in ") + place;
}

export function suggestions(p: Profile, name: string, args: Args) {
  const style = choice(args.question_style ?? p.question_style ?? "commerce", QUESTION_STYLES);
  const market = style === "commerce" && p.market ? " in " + p.market.slice(0, 90) : locationPhrase(p.market);
  const topics = p.topics.length ? p.topics.slice(0, 12) : [p.offering.slice(0, 90) || name];
  const year = integer(args.year ?? new Date().getUTCFullYear(), 1900, 2200, "Release year");
  const titles = listField(args.titles, "Titles", 12);
  if (style === "commerce") return commerceIdeas(p, topics, market);
  if (style === "media") return mediaIdeas(topics, titles, market, year);
  return topics.flatMap(topic => [
    { topic, intent: 2, question: `Where can I find ${topic}${market}?` },
    { topic, intent: 1, question: `Where can I read more about ${topic}?` },
    { topic, intent: 2, question: style === "catalog" ? `What's new in ${topic} for ${year}?` : `What should a beginner know about ${topic}?` },
  ]);
}

export const promptIdeas = operation(function* (ctx: ToolCtx, args: Args) {
  const { profile: p, name } = yield* getSite(ctx, args);
  const prompts = suggestions(p, name, args);
  return { suggestions: prompts.map(item => ({ ...item, market: p.market.slice(0, 120) })),
    guidance: "Edit these suggestions to match real audience questions. Confirm demand separately." };
});
