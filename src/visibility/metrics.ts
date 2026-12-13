import type { Site } from "../sites/model";
import type { Observation, PublisherInput } from "./model";
import { isOwned } from "./extract";

function fraction(n: number, total: number) { return total ? n / total : null; }

function frequencies(items: string[], limit = 15) {
  const counts = new Map<string, number>();
  for (const value of items) counts.set(value, (counts.get(value) ?? 0) + 1);
  return Array.from(counts, ([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, limit);
}

function groups<T>(rows: T[], label: (row: T) => string) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const key = label(row);
    const group = map.get(key) ?? [];
    group.push(row);
    map.set(key, group);
  }
  return map;
}

function ownCitations(rows: Observation[], site: Site) {
  return rows.filter(row => row.citations.some(url => isOwned(url, site.site_url)));
}

function brandMetrics(rows: Observation[], brand: string) {
  const reviews = rows.filter(row => row.review);
  const chosen = reviews.filter(row => row.review?.recommendations.includes(brand));
  const first = chosen.filter(row => row.review?.recommendations[0] === brand);
  const mentioned = rows.filter(row => row.mentions.includes(brand));
  const total = reviews.reduce((sum, row) => sum + row.review!.recommendations.length, 0);
  const byPrompt = groups(reviews, row => row.prompt_id);
  let balanced = 0;
  for (const subset of byPrompt.values()) {
    balanced += subset.filter(row => row.review?.recommendations.includes(brand)).length / subset.length;
  }
  return {
    brand, mentions: mentioned.length, mention_rate: fraction(mentioned.length, rows.length),
    recommendations: chosen.length, recommendation_rate: fraction(chosen.length, reviews.length),
    first: first.length, first_rate: fraction(first.length, reviews.length), share: fraction(chosen.length, total),
    balanced_rate: fraction(balanced, byPrompt.size),
  };
}

function brands(site: Site, rows: Observation[]) {
  const known = new Set([site.name, ...site.profile.competitors, ...rows.flatMap(r => r.mentions)]);
  return Array.from(known, brand => {
    const associations = rows.flatMap(row => row.review?.associations.filter(a => a.brand === brand) ?? []);
    const positive = associations.filter(a => a.sentiment === "positive").length;
    return { ...brandMetrics(rows, brand), positive_rate: fraction(positive, associations.length), tagged: associations.length,
      attributes: frequencies(associations.flatMap(a => a.attributes), 10), sentiment: frequencies(associations.map(a => a.sentiment)) };
  });
}

export function stats(site: Site, rows: Observation[]) {
  const citations = ownCitations(rows, site).length;
  const own = brandMetrics(rows, site.name);
  return {
    answers: rows.length, prompts: new Set(rows.map(r => r.prompt_id)).size, reviewed: rows.filter(row => row.review).length,
    citations, citation_rate: fraction(citations, rows.length), ...own,
    discrepancies: rows.reduce((n, a) => n + (a.review?.fact_issues.length ?? 0), 0),
  };
}

function citationRank(url: string, subset: Observation[], site: Site, total: number, prompts: number, input?: PublisherInput) {
  const reach = new Set(subset.map(row => row.prompt_id)).size;
  const mean = subset.reduce((n, row) => n + row.intent, 0) / subset.length;
  const coverage = reach / prompts;
  const frequency = subset.length / total;
  const effort = input?.effort ?? 1;
  const value = 100 * (frequency * 0.45 + coverage * 0.35 + mean / 5 * 0.2);
  const choices = subset.flatMap(row => row.review?.recommendations ?? []);
  return {
    url, domain: new URL(url).hostname, own: isOwned(url, site.site_url),
    citations: subset.length, reach, coverage, frequency, mean_intent: mean, effort, cost: input?.cost ?? null,
    score: Math.round(value / effort), score_per_cost: input?.cost ? value / effort / input.cost : null,
    note: input?.note ?? "", co_recommendations: frequencies(choices, 8),
    own_recommendations: choices.filter(b => b === site.name).length,
    reviewed: subset.filter(a => a.review).length, example_id: subset[0]!.id,
  };
}

export function publishers(site: Site, rows: Observation[], inputs: PublisherInput[]) {
  const byUrl = new Map<string, Observation[]>();
  for (const row of rows) {
    for (const url of new Set(row.citations)) {
      const list = byUrl.get(url) ?? [];
      list.push(row);
      byUrl.set(url, list);
    }
  }
  const prompts = new Set(rows.map(row => row.prompt_id)).size;
  const prefs = new Map(inputs.map(input => [input.url, input]));
  return Array.from(byUrl, ([url, subset]) => citationRank(url, subset, site, rows.length, prompts, prefs.get(url)))
    .sort((a, b) => b.score - a.score || b.citations - a.citations || a.url.localeCompare(b.url));
}

function discrepancies(rows: Observation[]) {
  return rows.flatMap(a => a.review?.fact_issues.map(issue => ({
    ...issue, id: a.id, engine: a.engine, observed_at: a.observed_at,
  })) ?? []);
}

function byQuestion(site: Site, rows: Observation[]) {
  return Array.from(groups(rows, row => row.prompt_id), ([id, subset]) => {
    const row = subset[0]!;
    return { id, question: row.question, topic: row.topic, market: row.market, intent: row.intent,
      ...stats(site, subset), alternatives: frequencies(subset.flatMap(a => a.review?.recommendations.filter(b => b !== site.name) ?? []), 3) };
  }).sort((a, b) => b.intent - a.intent || b.answers - a.answers);
}

export function analyze(site: Site, rows: Observation[], prefs: PublisherInput[]) {
  const urls = publishers(site, rows, prefs);
  return {
    summary: stats(site, rows),
    brands: brands(site, rows),
    engines: Array.from(groups(rows, row => row.engine), ([engine, subset]) => ({ engine, ...stats(site, subset) })),
    prompts: byQuestion(site, rows),
    urls, source_count: urls.length,
    domains: frequencies(rows.flatMap(r => [...new Set(r.citations.map(url => new URL(url).hostname))])),
    fact_issues: discrepancies(rows),
    searches: frequencies(rows.flatMap(a => a.searches)),
    followups: frequencies(rows.flatMap(a => a.followups)),
    trend: Array.from(groups(rows, r => new Date(r.observed_at * 1000).toISOString().slice(0, 10)),
      ([day, subset]) => ({ day, ...stats(site, subset) })).sort((a, b) => a.day.localeCompare(b.day)),
  };
}

export type Analysis = ReturnType<typeof analyze>;

export function matchedCohorts(site: Site, current: Observation[], previous: Observation[]) {
  const label = (row: Observation) => JSON.stringify([row.prompt_id, row.engine, row.model, row.channel]);
  const a = groups(current, label);
  const b = groups(previous, label);
  const comparable = [...a.keys()].filter(key => b.has(key));
  const aggregate = (sets: Map<string, Observation[]>) => {
    const groups = comparable.map(key => sets.get(key)!);
    const panels = groups.map(rows => stats(site, rows));
    const total = stats(site, groups.flat());
    const average = (metric: "citation_rate" | "recommendation_rate" | "mention_rate") => {
      const paired = panels.filter((item, index) => metric !== "recommendation_rate" || (
        item.reviewed && a.get(comparable[index]!)!.some(r => r.review) && b.get(comparable[index]!)!.some(r => r.review)));
      return fraction(paired.reduce((sum, item) => sum + (item[metric] ?? 0), 0), paired.length);
    };
    return { answers: total.answers, reviewed: total.reviewed, citation_rate: average("citation_rate"),
      mention_rate: average("mention_rate"), recommendation_rate: average("recommendation_rate") };
  };
  return { matched: comparable.length, current: aggregate(a), previous: aggregate(b),
    matched_reviewed: comparable.filter(key => a.get(key)!.some(r => r.review) && b.get(key)!.some(r => r.review)).length,
    excluded: a.size + b.size - 2 * comparable.length };
}
