import assert from "node:assert/strict";
import { token } from "./site-client.mjs";

const site_url = "https://tasks.example.com/";
const agent = await token("write", { sites: [site_url] });
const { tasks } = await agent.value("sites_list_tasks", { site_url, view: "ready" });
assert.equal(tasks.length, 1);
assert.equal(tasks[0].expired, true);
const reclaim = { site_url, id: tasks[0].id, revision: tasks[0].revision, session_id: "another-session" };
const current = await agent.value("sites_claim_task", reclaim);
assert.equal(current.state, "claimed");
assert.equal(current.expired, false);
assert.ok((await agent.call("sites_update_task", { ...reclaim, revision: current.revision, session_id: "timed-session", action: "renew" })).isError);
console.log("PASS expired task recovery and old session exclusion");
