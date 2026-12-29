import { operation, type Steps } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { Args } from "../sites/store";
import { groupKey, studyRows, type Tagged } from "./counts";
import type { Board, Comparison, CountRow, Rates, Study } from "./model";
import { loadStudy } from "./store";

type Data = { counts: CountRow[]; tagged: Tagged[] };
type Group = { counts: CountRow; brands: Map<string, Tagged> };
type Panel = Map<string, Group>;

function eligible(study: Study, data: Data): Panel {
  const groups: Panel = new Map();
  for (const item of data.counts) {
    if (item.observations >= study.target_runs && item.days >= study.minimum_days && item.observations === item.reviewed)
      groups.set(groupKey(item), { counts: item, brands: new Map() });
  }
  for (const row of data.tagged) groups.get(groupKey(row))?.brands.set(row.brand, row);
  return groups;
}

function mean(values: number[]) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

function scores(name: string, cells: Panel, other?: Panel): Rates {
  const rank: number[] = [], voice: number[] = [], sentiment: number[] = [];
  let mentions = 0, chosen = 0, first = 0, recommended = 0, tagged = 0;
  for (const [key, group] of cells) {
    const { observations, recommendations } = group.counts;
    const row = group.brands.get(name);
    const match = other?.get(key) ?? group;
    const peer = match.brands.get(name);
    mentions += (row?.mentions ?? 0) / observations;
    chosen += (row?.recommended ?? 0) / observations;
    first += (row?.first ?? 0) / observations;
    recommended += row?.recommended ?? 0;
    tagged += row?.tagged ?? 0;
    if (recommendations && match.counts.recommendations) voice.push((row?.recommended ?? 0) / recommendations);
    if (row?.recommended && peer?.recommended) rank.push(row.positions / row.recommended);
    if (row?.tagged && peer?.tagged) sentiment.push(row.positive / row.tagged);
  }
  return {
    mention_rate: mentions / cells.size, recommendation_rate: chosen / cells.size, first_rate: first / cells.size,
    mean_rank: mean(rank), share: mean(voice), positive_rate: mean(sentiment), tagged, recommended,
    rank_groups: rank.length, share_groups: voice.length, sentiment_groups: sentiment.length,
  };
}

function board(study: Study, groups: Panel, other?: Panel): Board {
  const counts = [...groups.values()].map(g => g.counts);
  const names = groups.size ? [study.brand, ...study.competitors] : [];
  return { groups: groups.size, answers: counts.reduce((n, c) => n + c.observations, 0),
    citation_rate: mean(counts.map(row => row.cited / row.observations)),
    brands: names.map(name => ({ name, metrics: scores(name, groups, other) })) };
}

export function compareStudies(study: Study, currentData: Data, previousData: Data) {
  const current = eligible(study, currentData);
  const previous = eligible(study, previousData);
  const pair = (a: Panel, b: Panel) => board(study, new Map([...a].filter(([key]) => b.has(key))), b);
  return { current: board(study, current), previous: board(study, previous),
    paired: { current: pair(current, previous), previous: pair(previous, current) } };
}

export const studyResults = operation(function* (ctx: ToolCtx, args: Args): Steps<Comparison> {
  const view = yield* loadStudy(ctx, args);
  const { current, previous } = yield* studyRows(ctx, view);
  const result = compareStudies(view.study, current, previous);
  const expected = view.study.prompt_ids.length * view.study.targets.length;
  const notes = ["One vote per question, engine, model and channel. Each group must meet the sample and day targets and have every answer reviewed.",
    "Comparisons use groups complete in both periods. Rank requires a recommendation, share requires any recommendation, and positive sentiment requires a tag on both sides.",
    "Citations count exact site hostnames. These observations describe sampled answers, not market share or causal effects."];
  if (result.paired.current.groups < expected) notes.push("Some groups have insufficient evidence. Changes apply only to the matched subset.");
  if ([...current.counts, ...previous.counts].some(c => c.recheck))
    notes.push("Some answers were classified with an unknown or different brand list. Check the sampling plan before re-reviewing.");
  if (view.profile_changed) notes.push("The current site brand, aliases or competitor list differs from the saved study. Recheck classifications.");
  if (view.dates.current.end_date === view.dates.today) notes.push("The current period includes today, which is still in progress.");
  return { ...view, ...result, expected, notes };
});
