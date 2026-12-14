import { siteTool } from "../sites/definition";
import { listSourceChecks, recordSourceCheck } from "./checks";
import { RELATIONS, FINDINGS } from "./model";
import { claimReport } from "./report";

const text = { type: "string" };
const int = { type: "integer" };
export const evidenceTools = [
  siteTool("claim_report", "Review declared support, conflicting sources, stale checks and flagged answers for each current site fact. No fetching. Defaults to 90 days of freshness.",
    claimReport, { freshness_days: int }),
  siteTool("list_source_checks", "Read the latest source checks per URL for one saved fact, or include history. Use revision when rechecking.",
    listSourceChecks, { fact: text, url: text, include_history: { type: "boolean" }, limit: int, offset: int }, ["fact"]),
  siteTool("record_source_check", "Record a source you actually inspected against a saved fact. Provide a short excerpt for support or contradiction and publisher for independent. Use revision=0 for a new URL, current revision for updates. No page is fetched.",
    recordSourceCheck, { fact: text, url: text, publisher: text, relation: { ...text, enum: RELATIONS }, finding: { ...text, enum: FINDINGS },
      checked_at: int, revision: int, excerpt: text, note: text, external_id: text }, ["fact", "url", "finding"], true),
];
