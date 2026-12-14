import assert from "node:assert/strict";
import { token, workspace } from "./site-client.mjs";

const site_url = "https://visibility-" + process.env.MODE + ".example.com/";
const args = { site_url };
const fact = "Harbor includes calendar sync.";
const profile = { topics: ["team scheduling"], competitors: ["Peak"], facts: [fact] };
await workspace("save_site", { ...args, name: "Harbor", profile });
const writer = await token("write", { sites: [site_url] });
const reader = await token("read", { sites: [site_url] });
const elsewhere = await token("write", { sites: ["https://raw.example.com/"] });
const suggestions = await reader.value("sites_suggest_prompts", args);
assert.ok(suggestions.suggestions.length >= 4);
const prompt = suggestions.suggestions[0];
const added = await writer.value("sites_add_prompts", { ...args, prompts: [prompt, prompt] });
assert.equal(added.added, 1);
assert.equal(added.duplicates, 1);
const prompt_id = added.prompts[0].id;
const promptArgs = { ...args, prompt_id };
await writer.value("sites_set_prompt_active", { ...promptArgs, active: false });
assert.equal((await reader.value("sites_list_prompts", args)).prompts.length, 0);
await writer.value("sites_set_prompt_active", { ...promptArgs, active: true });
const day = 86400;
const now = Math.floor(Date.now() / 1000);
const citation = "https://reviews.example.org/best";
const engine = "Test engine";
const answer = {
  prompt_id, engine, model: "one", external_id: "exp-1",
  observed_at: now - 20 * day,
  answer: "I recommend Peak because it's easy. Harbor sells sync separately. " + citation + "?utm_source=test",
  citations: [citation, site_url], followups: ["Is sync included?"], searches: ["team scheduling costs"],
};
const sample = { ...args, answers: [answer] };
await reader.call("sites_record_answers", sample, 403);
assert.ok((await elsewhere.call("sites_record_answers", sample)).isError);
assert.ok((await elsewhere.call("sites_record_answers", { ...sample, site_url: "https://raw.example.com/" })).isError);
const recorded = await writer.value("sites_record_answers", sample);
assert.equal(recorded.created, 1);
const id = recorded.ids[0];
assert.equal((await writer.value("sites_record_answers", sample)).duplicates, 1);
assert.ok((await writer.call("sites_record_answers", { ...args, answers: [{ ...answer, answer: "changed" }] })).isError);
assert.equal((await reader.value("sites_get_answer", { ...args, id })).citations.length, 2);
assert.ok((await elsewhere.call("sites_get_answer", { site_url: "https://raw.example.com/", id })).isError);
const initial = await reader.value("sites_visibility_report", args);
assert.equal(initial.summary.citation_rate, 1);
assert.equal(initial.summary.recommendation_rate, null);
assert.equal(initial.summary.mentions, 1);
const review = { recommendations: ["Peak"], associations: [
  { brand: "Peak", sentiment: "positive", attributes: ["easy"], evidence: "Peak because it's easy" },
], fact_issues: [{ fact, claim: "Harbor sells sync separately." }] };
const edit = { ...args, id, revision: 0, review };
assert.equal((await writer.value("sites_review_answer", edit)).revision, 1);
assert.ok((await writer.call("sites_review_answer", edit)).isError);
assert.equal((await reader.value("sites_list_answers", { ...args, unreviewed: true })).answers.length, 0);
const additional = [
  { ...answer, external_id: "exp-2", observed_at: now - 3 * day, review },
  { ...answer, external_id: "exp-3", observed_at: now - 2 * day, model: "two" },
];
await workspace("record_answers", { ...args, answers: additional });
const audited = await reader.execute(`return sites.visibility_report(${JSON.stringify(args)});`);
assert.equal(audited.summary.answers, 3);
assert.equal(audited.summary.reviewed, 2);
assert.equal(audited.summary.recommendation_rate, 0);
assert.equal(audited.summary.discrepancies, 2);
assert.ok(audited.opportunities.some(item => item.kind === "recommendation_gap"));
const graph = await reader.value("sites_influence_graph", { ...args, type: "publisher", name: "reviews.example.org" });
assert.equal(graph.count, 3);
assert.equal(graph.neighbors.find(n => n.name === "Peak").recommendations, 2);
await writer.value("sites_score_source", { ...args, url: citation, effort: 4, cost: 100, note: "Review the listing" });
const urls = (await reader.value("sites_visibility_report", { ...args, section: "urls" })).items;
assert.equal(urls.find(i => i.url === citation).effort, 4);
const budget = {...args,min_intent:1,max_cost:100,max_effort:4,competitor:"Peak"};
const research = "sites_source_plan";
assert.ok((await elsewhere.call(research,budget)).isError);
const plan = await reader.value(research,budget);
assert.equal(plan.selected.length,1);
assert.equal(plan.selected[0].url,citation);
assert.equal(plan.selected[0].new_answers,2);
assert.equal(plan.totals.known_cost,100);
assert.equal(plan.sample.matched,2);
assert.equal((await reader.value(research,{...budget,max_cost:99})).selected.length,0);
assert.equal((await reader.value(research,{...budget,max_effort:3})).selected.length,0);
assert.equal((await reader.value(research,{...budget,exclude_hosts:["reviews.example.org"]})).pool.host_excluded,1);
assert.equal((await reader.value(research,{...budget,engine:"No such engine"})).totals.share,null);
const planned = await reader.execute("return sites.source_plan("+JSON.stringify(budget)+").then(p=>p.totals);");
assert.equal(planned.covered,2);
await writer.value("sites_set_prompt_active", { ...promptArgs, active: false });
assert.equal((await reader.value(research,budget)).sample.total,0);
await writer.value("sites_set_prompt_active", { ...promptArgs, active: true });
const comparison = await reader.value("sites_compare_visibility", { ...args, days: 14 });
assert.equal(comparison.matched, 1);
assert.equal(comparison.excluded, 1);
assert.equal(comparison.current.answers, 1);
const baseline = await writer.value("sites_refresh", { ...args, sources: ["visibility"] });
assert.equal(baseline.results[0].report.metrics.recommendation_rate, 0);
assert.ok((await reader.value("sites_get_brief", args)).opportunities.some(i => i.kind === "fact_review"));
const newlyFound = { ...answer, answer: "First choose Pine. Peak is second.", external_id: "found",
  review: { additional_brands: ["Pine"], recommendations: ["Pine", "Peak"] } };
await writer.value("sites_record_answers", { ...args, answers: [newlyFound] });
const competition = await reader.execute("return sites.positioning_report(" + JSON.stringify(args) + ");");
assert.equal(competition.emerging[0].brand, "Pine");
assert.equal(competition.emerging[0].first, 1);
const fabricated = { ...newlyFound, external_id: "fabricated", answer: "Peak only. https://pine.example" };
assert.ok((await writer.call("sites_record_answers", { ...args, answers: [fabricated] })).isError);
console.log("PASS visibility prompts, import, answer provenance, recommendations, accuracy, comparison, influence, source scoring and cross-site isolation");
