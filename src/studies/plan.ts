import * as Effect from "effect/Effect";
import { operation, type Steps } from "../effects/program";
import type { ToolCtx } from "../registry";
import type { Args } from "../sites/store";
import { choice, integer } from "../sites/validate";
import { counts, groupKey } from "./counts";
import { STATES, type Cell, type CountRow, type Plan, type Question, type Study, type StudyPreview } from "./model";
import { loadStudy, questions } from "./store";

function empty(prompt_id: string, target: number): CountRow {
  return { prompt_id, target, observations: 0, reviewed: 0, recheck: 0, recommendations: 0, cited: 0, days: 0, today: 0, last_at: null, review_id: null };
}

function todayGoal(study: Study, row: CountRow, remaining: number, days: number) {
  const perDay = Math.ceil(study.target_runs / study.minimum_days);
  const reserve = Math.max(0, days - (row.today ? 0 : 1));
  return Math.max(0, Math.min(perDay - row.today, remaining - reserve));
}

export function planCell(view: StudyPreview, question: Question, row: CountRow): Cell {
  const { study, dates } = view;
  const remaining_days = Math.max(0, study.minimum_days - row.days);
  const remaining = Math.max(remaining_days, study.target_runs - row.observations);
  const current = dates.current.end_date === dates.today;
  const suggested_today = question.active && current ? todayGoal(study, row, remaining, remaining_days) : 0;
  const state = row.reviewed < row.observations ? "review" : !remaining ? "complete" : !question.active ? "paused" :
    !current ? "closed" : suggested_today ? "collect" : "wait";
  return { ...row, question, remaining, remaining_days, suggested_today, state };
}

function summary(cells: Cell[], study: Study) {
  const counts = { complete: 0, review: 0, collect: 0, wait: 0, paused: 0, closed: 0 };
  const totals = { cells: cells.length, target: cells.length * study.target_runs, sampled: 0, complete: 0,
    observations: 0, remaining: 0, pending: 0, reviewed: 0, recheck: 0, suggested_today: 0 };
  for (const c of cells) {
    counts[c.state]++;
    totals.observations += c.observations;
    totals.pending += c.observations - c.reviewed;
    totals.reviewed += c.reviewed;
    totals.recheck += c.recheck;
    totals.remaining += c.remaining;
    totals.suggested_today += c.suggested_today;
    if (!c.remaining) totals.sampled++;
    if (c.state === "complete") totals.complete++;
  }
  return { counts, totals };
}

function guidance(view: StudyPreview) {
  const notes = ["Exact question, engine, model and channel. Dates use UTC. Plan counts refer to all selected questions.",
    "Suggested observations are a pacing guide only. Paid API calls need separate approval, quota and budget."];
  if (view.profile_changed) notes.push("The brand list or aliases changed. Verify the classification of earlier answers before comparing.");
  if (view.dates.current.days < view.study.minimum_days) notes.push("Choose a longer period to meet the minimum number of distinct days.");
  if (view.study.prompt_ids.length < 10) notes.push("This is a small question set. Check that it covers your important buying decisions.");
  return notes;
}

export const samplingPlan = operation(function* (ctx: ToolCtx, args: Args): Steps<Plan> {
  const view = yield* loadStudy(ctx, args);
  const state = args.state ? choice(args.state, STATES) : null;
  const limit = integer(args.limit ?? 25, 1, 100, "Limit");
  const offset = integer(args.offset ?? 0, 0, 1000000, "Offset");
  const [prompts, data] = yield* Effect.all([questions(ctx, view.study), counts(ctx, view)], { concurrency: 4 });
  const index = new Map(data.map(row => [groupKey(row), row]));
  const cells = prompts.flatMap(p => view.study.targets.map((_, target) => {
    const row = empty(p.id, target);
    return planCell(view, p, index.get(groupKey(row)) ?? row);
  }));
  const selected = cells.filter(c => !state || c.state === state).sort((a, b) =>
    STATES.indexOf(a.state) - STATES.indexOf(b.state) || b.question.intent - a.question.intent ||
    a.observations - b.observations || a.prompt_id.localeCompare(b.prompt_id) || a.target - b.target);
  return { ...view, ...summary(cells, view.study), notes: guidance(view), total: selected.length,
    cells: selected.slice(offset, offset + limit), next: selected.length > limit + offset ? offset + limit : null };
});
