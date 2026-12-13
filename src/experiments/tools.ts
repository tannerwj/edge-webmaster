import { siteTool } from "../sites/definition";
import { DECISIONS, METRIC_SOURCES } from "./model";
import { closeExperiment, getExperiment, listExperiments, measureExperiment, planExperiment, startExperiment } from "./store";

const text = { type: "string" };
const int = { type: "integer" };
const identity = { id: text, revision: int };
const update = ["id", "revision"];
export const experimentTools = [
  siteTool("plan_experiment", "Define the hypothesis, days per period, source, metric and minimum improvement (percentage points for rates, absolute units for counts). Optional control_url compares two pages. GA4 requires its reporting time_zone. No provider requests.",
    planExperiment, {
      title: text, hypothesis: text, source: { ...text, enum: METRIC_SOURCES },
      metric: { ...text, description: "Search and Google AI use clicks, impressions, ctr. GA4 uses sessions or key_events. Visibility uses mention_rate, citation_rate, recommendation_rate, first_rate, share or positive_rate." },
      minimum_change: { type: "number" }, direction: { ...text, enum: ["increase", "decrease"] },
      days: int, url: text, control_url: text, time_zone: text,
      prompt_id: text, topic: text, market: text, engine: text, model: text, channel: text, external_id: text,
    }, ["title", "hypothesis", "source", "metric", "minimum_change"], true),
  siteTool("start_experiment", "Link an existing site change to the plan. Compares equal windows excluding launch day. No content or provider changes.",
    startExperiment, { ...identity, change_id: text }, [...update, "change_id"], true),
  siteTool("list_experiments", "List permitted tests, measurement dates, outcomes and decisions.",
    listExperiments, { include_closed: { type: "boolean" }, limit: int, offset: int }),
  siteTool("get_experiment", "Read a measurement plan and up to ten recorded results, newest first.",
    getExperiment, { id: text }, ["id"]),
  siteTool("measure_experiment", "Read both complete periods from Google or compare stored answer groups. Saves directional evidence and flags incomplete data. Uses provider read quotas.",
    measureExperiment, identity, update, true),
  siteTool("close_experiment", "Record a final decision and rationale. Does not apply changes or perform a rollback.",
    closeExperiment, { ...identity, decision: { ...text, enum: DECISIONS }, note: text }, [...update, "decision", "note"], true),
];
