import { obj } from "../registry";
import { siteTool } from "../sites/definition";
import { STATES } from "./model";
import { GAP_VIEWS } from "./gap-model";
import { studyGaps } from "./gaps";
import { samplingPlan } from "./plan";
import { studyResults } from "./results";
import { createStudy, listStudies } from "./store";

const text = { type: "string" };
const int = { type: "integer" };
const page = { limit: int, offset: int };
const window = { study_id: text, days: int, end_date: text };
const target = obj({ engine: text, model: text, channel: { ...text, enum: ["import", "api"] } }, ["engine"]);

export const studyTools = [
  siteTool("create_study", "Freeze 1–100 active questions, up to six engine/model/channel targets and the current competitors. Defaults to ten observations across three UTC days. Exact model matches only. No paid runs or permissions.",
    createStudy, { title: text, prompt_ids: { type: "array", items: text }, targets: { type: "array", items: target },
      target_runs: int, minimum_days: int, external_id: text }, ["title", "prompt_ids", "targets"], true),
  siteTool("list_studies", "List reusable question sets and sampling targets for a site.", listStudies, page),
  siteTool("sampling_plan", "Find missing samples, review IDs and recommended pacing. Uses all matching answers in the last 28 UTC days by default, with inclusive end_date YYYY-MM-DD. No provider calls.",
    samplingPlan, { ...window, ...page, state: { ...text, enum: STATES } }, ["study_id"]),
  siteTool("study_gaps", "Which buyer questions cite this site but recommend a rival? See reviewed groups, first choices, example answer IDs and whether removing a single UTC day changes a matched trend. Use view lost, cited, mixed, sensitive, decline or gain. Local reads.",
    studyGaps,{...window,...page,previous_end_date:text,view:{...text,enum:GAP_VIEWS}},["study_id"]),
  siteTool("study_results", "Compare brand choices using fully sampled and reviewed question groups. Uses all matching answers, with equal weight per group. Optionally choose earlier previous_end_date for a gap.",
    studyResults, { ...window, previous_end_date: text }, ["study_id"]),
];
