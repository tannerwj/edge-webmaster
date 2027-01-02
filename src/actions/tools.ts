import { siteTool } from "../sites/definition";
import { rejectAction, resolveAction, sendAction } from "./decisions";
import type { SubmissionAccess } from "../sites/model";
import { OPERATIONS, permittedSubmissions, STATES } from "./model";
import { proposeAction, submitAction } from "./proposals";
import { getAction, listActions, withdrawAction } from "./store";

const text = { type: "string" };
const number = { type: "integer" };

const required = ["operation", "urls", "reason", "external_id"];
function fields(operations: string[]) {
  return { operation: { ...text, enum: operations }, urls: { type: "array", items: text, minItems: 1, maxItems: 50 },
    reason: text, change_id: text, external_id: text };
}

export function submissionTool(level: SubmissionAccess) {
  return siteTool("submit_action", "Send a submission immediately under this website's delegated permission. Check sites.readiness.can_submit first. One sitemap or up to 50 changed public HTTPS URLs. Reuse the same external_id for identical retries. Returns the existing receipt for a repeat and never approves a pending proposal.",
    submitAction, fields(permittedSubmissions(level)), required, true);
}

export const actionTools = [
  siteTool("propose_action", "Queue one exact submission for the owner to review within 24 hours. Sends nothing. One sitemap or up to 50 changed public HTTPS URLs. Use a stable external_id per change and provider. A linked change must include every URL.",
    proposeAction, fields(Object.keys(OPERATIONS)), required, true),
  siteTool("list_actions", "List submission history and outstanding requests for permitted properties. Follow next with offset. Check uncertain delivery at the provider before any new proposal.",
    listActions, { status: { ...text, enum: STATES }, offset: number, limit: number }),
  siteTool("get_action", "Read the immutable proposal, URLs and receipt. Accepted submissions do not establish indexing.",
    getAction, { id: text }, ["id"]),
  siteTool("withdraw_action", "Withdraw one of your own pending submissions before the owner sends it.",
    withdrawAction, { id: text }, ["id"], true),
];

export const actionAdministration = [
  siteTool("send_action", "Approve and submit the reviewed request once.", sendAction, {}, [], true),
  siteTool("reject_action", "Reject a pending request.", rejectAction, {}, [], true),
  siteTool("resolve_action", "Resolve uncertain delivery after verifying with the provider.", resolveAction, {}, [], true),
];
