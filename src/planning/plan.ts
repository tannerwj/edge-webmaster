import type { PublisherInput } from "../visibility/model";
import { candidates, cohort, distinct } from "./pool";
import { marginal, selectPlan } from "./select";
import type { AnswerPoint, Candidate, Choice, Limits, SourcePlan, Weighted } from "./model";

function names(rows: Weighted[]) {
  const names = new Map<string,number>();
  for (const row of rows) for (const name of new Set(row.choices)) names.set(name,(names.get(name) ?? 0)+1);
  return Array.from(names,([name,answers])=>({name,answers})).sort((a,b)=>b.answers-a.answers).slice(0,5);
}

function explain(selected: Candidate[], rows: Weighted[], weight: number) {
  const seen = new Set<number>();
  const prompts = new Set<string>();
  const result: Choice[] = [];
  let cumulative = 0;
  const remaining = [...selected];
  while (remaining.length) {
    remaining.sort((a,b)=>marginal(seen,b,rows)-marginal(seen,a,rows) || a.effort-b.effort);
    const item = remaining.shift()!;
    const added_share = marginal(seen,item,rows)/weight;
    cumulative += added_share;
    const subset = item.rows.map(i=>rows[i]!);
    const fresh = item.rows.filter(i=>!seen.has(i)).map(i=>rows[i]!);
    const before = prompts.size;
    for (const i of item.rows) {
      seen.add(i);
      prompts.add(rows[i]!.prompt_id);
    }
    const { url,host,effort,cost,estimated,days } = item;
    result.push({
      url,host,effort,cost,estimated,days,added_share,cumulative_share:Math.min(1,cumulative),
      citations:subset.length,questions:distinct(subset),new_answers:fresh.length,new_questions:prompts.size-before,
      recommendations:names(subset), examples:fresh.slice(0,3).map(({id,prompt_id,question,engine})=>({id,prompt_id,question,engine})),
    });
  }
  return result;
}

function openQuestions(rows: Weighted[], seen: Set<number>, weight: number) {
  const pending = new Map<string,SourcePlan["uncovered"][number]>();
  rows.forEach((r,i)=>{
    if (seen.has(i)) return;
    const item = pending.get(r.prompt_id) ?? {prompt_id:r.prompt_id,question:r.question,answers:0,example:r.id,weight_share:0};
    item.answers++;
    item.weight_share += r.weight/weight;
    pending.set(r.prompt_id,item);
  });
  return [...pending.values()].sort((a,b)=>b.weight_share-a.weight_share).slice(0,10);
}

const methodology = "Each active question gets its intent weight, split equally among engine, model and collection groups and then across eligible answers per group. " +
  "Coverage is the share of matched answer weight citing at least one chosen external URL. No-citation answers remain in the denominator. " +
  "Effort defaults to 3 of 5. A cost cap requires known costs, rounded up to hundredths. Hostnames collapse www. Verify ownership, actual excerpts and editorial independence separately. No spending or outreach. Co-occurrence cannot predict influence or financial return.";

export function planSources(site_url: string, name: string, answers: AnswerPoint[], inputs: PublisherInput[], limits: Limits, notes: string[]=[]): SourcePlan {
  const limited = [...notes];
  const { sample,matched } = cohort(answers,name,limits);
  const { choices,pool,without } = candidates(site_url,matched,inputs,limits);
  if (pool.eligible>choices.length) limited.push("Evaluated the top 1,000 eligible URLs by individual weighted coverage.");
  const total = matched.reduce((n,row)=>n+row.weight,0);
  const { result,strategy } = selectPlan(choices,matched,limits);
  const selected = explain(result.selected,matched,total);
  const totals = {
    effort:result.effort, estimated_effort:selected.filter(row=>row.estimated).length, known_cost:result.cost/100, unknown_cost:result.missing,
    covered:result.union.size, questions:distinct(Array.from(result.union,i=>matched[i]!)),
    share:total ? Math.min(1,result.weight/total) : null,
    overlap:selected.reduce((n,r)=>n+r.citations,0)-result.union.size,
  };
  return {site_url,limits,sample:{ ...sample,without_external:without },pool,selected,totals,strategy,limited,
    uncovered:openQuestions(matched,result.union,total),methodology};
}
