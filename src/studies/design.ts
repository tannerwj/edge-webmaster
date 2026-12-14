import { DAY_MS, dayOffset } from "../signals/period";
import type { Site } from "../sites/model";
import type { Args } from "../sites/store";
import { choice, integer, listField, textField } from "../sites/validate";
import { isRecord, OpError } from "../util";
import { brandList } from "../visibility/brands";
import { ENGINES } from "../visibility/model";
import type { Range, StudySpec, Target } from "./model";

function target(value: unknown): Target {
  if (!isRecord(value)) throw new OpError("Provide an engine, channel and optional model for each target.");
  const channel = choice(value.channel ?? "import", ["api", "import"] as const);
  const engine = textField(value.engine, "Engine", 80, true);
  if (channel === "api") choice(engine, ENGINES);
  return { engine, model: textField(value.model, "Model", 100, channel === "api"), channel };
}

export function studySpec(site: Site, args: Args): StudySpec {
  const ids = listField(args.prompt_ids, "questions", 100, 80).sort();
  if (!ids.length) throw new OpError("Choose between one and 100 active questions.");
  if (!Array.isArray(args.targets) || !args.targets.length || args.targets.length > 6)
    throw new OpError("Choose between one and six engine targets.");
  const targets = args.targets.map(target);
  if (new Set(targets.map(item => JSON.stringify(item))).size !== targets.length)
    throw new OpError("Use distinct engine, model and channel combinations.");
  const count = integer(args.target_runs ?? 10, 1, 30, "Observations per question and target");
  return {
    title: textField(args.title, "Study title", 140, true),
    ...brandList(site),
    prompt_ids: ids, targets, target_runs: count,
    minimum_days: integer(args.minimum_days ?? Math.min(3, count), 1, count, "Distinct days"),
  };
}

function day(value: unknown, latest: string) {
  const date = textField(value, "Date", 10, true);
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) || dayOffset(date, 0) !== date ||
    date > latest || date < "2000-01-01") throw new OpError("Use a real UTC date in YYYY-MM-DD format up to " + latest + ".");
  return date;
}

export function studyRange(args: Args, today: string): Range {
  const end_date = day(args.end_date ?? today, today);
  const days = integer(args.days ?? 28, 1, 365, "Days per period");
  const start_date = dayOffset(end_date, 1 - days);
  const last = dayOffset(start_date, -1);
  const prior = day(args.previous_end_date ?? last, last);
  return {
    current: { start_date, end_date, days },
    previous: { start_date: dayOffset(prior, 1 - days), end_date: prior, days },
    today,
  };
}

export function bounds(range: Range) {
  const window = (start: string, end: string) => [Date.parse(start) / 1000, (Date.parse(end) + DAY_MS) / 1000] as const;
  return {
    current: window(range.current.start_date, range.current.end_date),
    previous: window(range.previous.start_date, range.previous.end_date),
    today: Date.parse(range.today) / 1000,
  };
}
