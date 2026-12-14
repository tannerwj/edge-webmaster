import type { Site } from "../sites/model";
import type { Association, Observation } from "./model";

interface Example { id: string; question: string; engine: string; quote: string; sentiment: string; rank: number | null }
type Pool = { name: string; answers: number; first: number; recommended: number; missed: number; commercial: number;
  prompts: Set<string>; days: Set<number>; engines: Set<string>; examples: Example[] };
interface Attribute extends Pool { label: string; positive: number; negative: number }

const clean = (value: string) => value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
const key = (name: string, label: string) => JSON.stringify([clean(name), clean(label)]);

function pool(name: string): Pool {
  return { name, answers: 0, first: 0, recommended: 0, missed: 0, commercial: 0,
    prompts: new Set(), days: new Set(), engines: new Set(), examples: [] };
}

function note(group: Pool, row: Observation, owner: string, detail?: Association) {
  const choices = row.review!.recommendations;
  const rank = choices.findIndex(choice => clean(choice) === clean(group.name)) + 1;
  group.answers++;
  if (rank === 1) group.first++;
  if (rank) {
    group.recommended++;
    if (!choices.includes(owner)) group.missed++;
    if (row.intent >= 4) group.commercial++;
  }
  group.prompts.add(row.prompt_id);
  group.engines.add(row.engine);
  group.days.add(Math.floor(row.observed_at / 86400));
  if (group.examples.length < 3) group.examples.push({
    id: row.id, question: row.question, engine: row.engine, quote: detail?.evidence ?? "",
    sentiment: detail?.sentiment ?? "", rank: rank || null,
  });
}

function track(map: Map<string, Attribute>, tag: Association, row: Observation, owner: string) {
  const seen = new Set<string>();
  for (const label of tag.attributes) {
    const pair = key(tag.brand, label);
    if (seen.has(pair)) continue;
    seen.add(pair);
    if (map.size >= 2500 && !map.has(pair)) continue;
    const stat: Attribute = map.get(pair) ?? { ...pool(tag.brand), label, positive: 0, negative: 0 };
    note(stat, row, owner, tag);
    if (tag.sentiment === "positive") stat.positive++;
    if (tag.sentiment === "negative") stat.negative++;
    map.set(pair, stat);
  }
}

function summarize(item: Pool) {
  const { prompts, engines, days, answers, first, recommended, commercial, examples, name, missed } = item;
  return { brand: name, answers, first, recommended, commercial, missed, examples,
    questions: prompts.size, days: days.size, engines: engines.size };
}

function attributeView(item: Attribute, map: Map<string, Attribute>, owner: string) {
  const own = map.get(key(owner, item.label));
  let overlap = 0;
  if (own) for (const prompt of item.prompts) if (own.prompts.has(prompt)) overlap++;
  return { ...summarize(item), attribute: item.label, positive: item.positive, negative: item.negative,
    same_question_tags: overlap, own_tags: own?.answers ?? 0, own_positive: own?.positive ?? 0,
    pattern: item.prompts.size >= 2 && item.days.size >= 2 };
}

export function positioning(site: Site, rows: Observation[], brand = "", limit = 15) {
  const byTag = new Map<string, Attribute>();
  const newNames = new Map<string, Pool>();
  const known = new Set([site.name, ...site.profile.aliases, ...site.profile.competitors].map(clean));
  const reviews = rows.filter(row => row.review);
  for (const row of reviews) {
    for (const other of row.review!.additional_brands ?? []) {
      if (known.has(clean(other))) continue;
      const item = newNames.get(clean(other)) ?? pool(other);
      note(item, row, site.name);
      newNames.set(clean(other), item);
    }
    for (const tag of row.review!.associations) track(byTag, tag, row, site.name);
  }
  const emerging = [...newNames.values()].map(summarize).sort((a, b) =>
    b.commercial - a.commercial || b.first - a.first || b.questions - a.questions || b.answers - a.answers);
  const entries = [...byTag.values()].filter(v => brand ? clean(v.name) === clean(brand) : v.name !== site.name);
  const attributes = entries.map(item => attributeView(item, byTag, site.name)).sort((a, b) =>
    Number(b.pattern) - Number(a.pattern) || b.missed - a.missed || b.commercial - a.commercial || b.questions - a.questions || b.positive - a.positive);
  return {
    reviewed: reviews.length, observations: rows.length, emerging: emerging.slice(0, limit), additional_count: emerging.length,
    attributes: attributes.slice(0, limit), attributes_found: attributes.length, capped: byTag.size >= 2500,
  };
}
