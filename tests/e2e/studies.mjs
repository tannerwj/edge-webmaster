import assert from "node:assert/strict";
import { token, workspace } from "./site-client.mjs";

const site_url = "https://brands.example.com/";
const name = "Lark";
const rival = "Sparrow";
const args = { site_url };
const profile = { competitors: [rival], aliases: ["Bluebird"] };
await workspace("save_site", { ...args, name, profile });
const reader = await token("read", { sites: [site_url] });
const writer = await token("write", { sites: [site_url] });
const outsider = await token("read", { sites: ["https://second.example.com/"] });
const command = "sites_create_study";
const prompts = count => Array.from({ length: count }, (_, i) => ({ question: "Best tool for market " + i + "?", intent: 1 + i % 5 }));
const { prompts: questions } = await workspace("add_prompts", { ...args, prompts: prompts(100) });
const prompt_ids = questions.map(p => p.id);
const targets = [{ engine: "Examples", model: "X" }, { engine: "Examples", model: "Y" }];
const spec = { ...args, prompt_ids: prompt_ids.slice(0, 2), targets, external_id: "aug", title: "Buyer choices" };
await reader.call(command, spec, 403);
const { study, created } = await writer.value(command, spec);
assert.equal(study.target_runs, 10);
assert.equal(study.minimum_days, 3);
assert.ok(created);
assert.equal((await writer.value(command, spec)).created, false);
assert.ok((await writer.call(command, { ...spec, title: "collision" })).isError);
assert.ok((await writer.call(command, { ...spec, external_id: "bad", prompt_ids: ["missing"] })).isError);
assert.ok((await writer.call(command, { ...spec, targets: [targets[0], targets[0]] })).isError);
const check = { ...args, study_id: study.id };
assert.ok((await outsider.call("sites_sampling_plan", check)).isError);
assert.ok((await outsider.call("sites_study_results", { ...check, site_url: "https://second.example.com/" })).isError);
const planned = await reader.value("sites_sampling_plan", check);
assert.equal(planned.totals.target, 40);
assert.equal(planned.totals.suggested_today, 16);
assert.equal(planned.counts.collect, 4);
await workspace("set_prompt_active", { ...args, prompt_id: prompt_ids[0], active: false });
assert.equal((await reader.value("sites_sampling_plan", check)).counts.paused, 2);
await workspace("set_prompt_active", { ...args, prompt_id: prompt_ids[0], active: true });
const time = Date.parse("2026-09-08T12:00:00Z") / 1000;
function answer(prompt_id, model, index, prior, recommendations) {
  const observed_at = time + (index % 3 - (prior ? 7 : 0)) * 86400 + index;
  return { engine: "Examples", prompt_id, model, observed_at, answer: "Bluebird is easy. Sparrow is fast.",
    citations: model === "X" ? [site_url + "plans"] : ["https://other.example.com/"],
    review: { recommendations, associations: [{ brand: name, sentiment: prior ? "neutral" : "positive", evidence: "Bluebird is easy." }] } };
}
const batch = [];
for (let i = 0; i < 10; i++) {
  batch.push(answer(prompt_ids[0], "X", i, false, [name, rival]));
  batch.push(answer(prompt_ids[0], "X", i, true, [rival, name]));
  batch.push(answer(prompt_ids[0], "Y", i, false, [rival]));
  batch.push(answer(prompt_ids[0], "Y", i + 10, false, [rival]));
  batch.push(answer(prompt_ids[0], "Y", i, true, []));
  batch.push({ ...answer(prompt_ids[1], "X", i, false, [name]), observed_at: time + i });
  batch.push(answer(prompt_ids[1], "Z", i, false, [name]));
  batch.push({ ...answer(prompt_ids[1], "Y", i, false, [name]), ...(i === 0 && { review: null }) });
}
async function importRows(entries) {
  for (let i = 0; i < entries.length; i += 25) {
    const answers = entries.slice(i, i + 25);
    assert.equal((await workspace("record_answers", { ...args, answers })).created, answers.length);
  }
}
await importRows(batch);
const period = { ...check, end_date: "2026-09-14", days: 7 };
const plan = await reader.execute("return sites.sampling_plan(" + JSON.stringify(period) + ");");
assert.equal(plan.totals.observations, 50);
assert.equal(plan.totals.pending, 1);
assert.equal(plan.totals.complete, 2);
assert.equal(plan.totals.remaining, 2);
assert.equal(plan.counts.closed, 1);
assert.equal(plan.counts.review, 1);
const pending = await reader.value("sites_sampling_plan", { ...period, state: "review" });
assert.equal(pending.cells.length, 1);
assert.ok(pending.cells[0].review_id);
const compare = await reader.value("sites_study_results", period);
assert.equal(compare.current.answers, 30);
assert.equal(compare.current.citation_rate, .5);
assert.equal(compare.paired.previous.answers, 20);
const result = compare.paired.current.brands[0];
assert.equal(result.name, name);
assert.equal(result.metrics.recommendation_rate, .5);
assert.equal(result.metrics.first_rate, .5);
assert.equal(result.metrics.mention_rate, 1);
assert.equal(result.metrics.mean_rank, 1);
assert.equal(result.metrics.positive_rate, 1);
assert.equal(result.metrics.sentiment_groups, 2);
assert.equal(result.metrics.share, .5);
assert.equal(result.metrics.share_groups, 1);
assert.equal(compare.paired.previous.brands[0].metrics.mean_rank, 2);
assert.equal(compare.paired.previous.brands[0].metrics.first_rate, 0);
assert.equal(compare.paired.previous.brands[0].metrics.positive_rate, 0);
assert.equal(compare.paired.current.brands[1].metrics.positive_rate, null);
assert.ok((await reader.call("sites_study_results", { ...period, previous_end_date: "2026-09-08" })).isError);
await workspace("save_site", { ...args, name, profile: { ...profile, aliases: [] }, revision: 1 });
assert.equal((await reader.value("sites_sampling_plan", period)).profile_changed, true);
assert.equal((await reader.value("sites_list_studies", args)).studies.length, 1);
await workspace("record_answers", { ...args, answers: [answer(prompt_ids[0], "X", 20, false, [name])] }, 400);
const stale = await workspace("record_answers", { ...args, answers: [
  { ...answer(prompt_ids[0], "X", 21, false, [rival]), review: { recommendations: [rival] } },
] });
await workspace("save_site", { ...args, name, profile, revision: 2 });
const queue = (await reader.value("sites_list_answers",{...args,unreviewed:true,limit:100})).answers;
assert.ok(queue.some(a=>a.id===stale.ids[0] && a.needs_recheck && a.recommendations===null));
const old = await reader.value("sites_get_answer",{...args,id:stale.ids[0]});
assert.ok(old.needs_recheck && old.review.recommendations.includes(rival));
assert.ok(!("classification" in old));
assert.equal((await reader.value("sites_visibility_report",args)).recheck,1);
assert.equal((await reader.value("sites_influence_graph",args)).recheck,1);
assert.equal((await reader.value("sites_readiness",args)).coverage.unreviewed,queue.length);
assert.equal((await reader.value("sites_portfolio",{})).sites[0].unreviewed,queue.length);
const changed = await reader.value("sites_sampling_plan", { ...period, state: "review" });
assert.equal(changed.totals.recheck, 1);
assert.ok(changed.cells.some(c => c.review_id === stale.ids[0]));
assert.equal((await reader.value("sites_study_results", period)).current.groups, 1);
await workspace("review_answer", { ...args, id: stale.ids[0], revision: 0, review: { recommendations: [rival] } });
assert.equal((await reader.value("sites_sampling_plan", period)).totals.recheck, 0);
assert.equal((await reader.value("sites_visibility_report",args)).recheck,0);
assert.equal((await reader.value("sites_portfolio",{})).sites[0].unreviewed,queue.length-1);
assert.equal((await reader.value("sites_study_results", period)).current.groups, 2);
assert.equal((await reader.value("sites_sampling_plan", period)).profile_changed, false);
console.log("PASS study isolation, model separation, review gaps, balanced rates, exact rank and sentiment comparisons");
const large = await writer.value(command, { ...spec, prompt_ids, title: "Large panel", external_id: "volume" });
const id = large.study.id;
const october = time + 30 * 86400;
const bulk = prompt_ids.flatMap(p => ["X", "Y"].flatMap(model =>
  Array.from({ length: 10 }, (_, i) => ({ ...answer(p, model, i, false, [rival]), observed_at: october + i % 3 * 86400 + i }))));
await importRows(bulk);
const query = { ...args, study_id: id, end_date: "2026-10-14", days: 7 };
const start = performance.now();
const full = await reader.value("sites_study_results", query);
const coverage = await reader.value("sites_sampling_plan", { ...query, limit: 10 });
assert.equal(coverage.totals.complete, 200);
assert.equal(coverage.cells.length, 10);
assert.equal(coverage.next, 10);
assert.equal(full.current.answers, 2000);
assert.equal(full.previous.groups, 0);
assert.equal(full.paired.current.groups, 0);
assert.equal(full.paired.current.brands.length, 0);
assert.equal(full.current.brands[1].metrics.recommendation_rate, 1);
console.log("PASS 100 questions, two models, 2,000 observations and 200 complete groups in " + Math.round(performance.now() - start) + " ms for both local reports");

const mapStart = performance.now();
const mapped = await reader.value("sites_answer_coverage",{ ...args, since: october, until: october + 7*86400, limit: 25 });
assert.equal(mapped.total,100);
assert.equal(mapped.questions.length,25);
assert.equal(mapped.next,25);
assert.equal(mapped.limited.length,0);
assert.ok(mapped.questions.every(q => q.stats.answers === 20 && q.stats.reviewed === 20));
console.log("PASS answer coverage across 100 questions and 2,000 observations in " + Math.round(performance.now()-mapStart) + " ms locally");

const sourceStart=performance.now();
const sources=await reader.value("sites_source_plan",{...args,since:october,until:october+7*86400,min_intent:1});
assert.equal(sources.sample.total,2000);
assert.equal(sources.sample.groups,200);
assert.equal(sources.sample.matched,2000);
assert.equal(sources.sample.matched_questions,100);
assert.equal(sources.limited.length,0);
console.log("PASS source plan across 2,000 observations in",Math.round(performance.now()-sourceStart),"ms locally");
