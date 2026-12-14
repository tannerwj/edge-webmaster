import type { PublisherInput } from "../visibility/model";
import { isOwned } from "../visibility/extract";
import type { AnswerPoint, Weighted, Candidate, Limits, SourcePlan } from "./model";

export const distinct = (rows: AnswerPoint[])=>new Set(rows.map(r=>r.prompt_id)).size;
const key = (row: AnswerPoint)=>JSON.stringify([row.prompt_id,row.engine,row.model,row.channel]);

function balance(rows: AnswerPoint[]): Weighted[] {
  const sizes = new Map<string,number>();
  const groups = new Map<string,number>();
  for (const row of rows) {
    const group = key(row);
    const before = sizes.get(group) ?? 0;
    sizes.set(group,before+1);
    if (!before) groups.set(row.prompt_id,(groups.get(row.prompt_id) ?? 0)+1);
  }
  return rows.map(row=>({ ...row,weight:row.intent/groups.get(row.prompt_id)!/sizes.get(key(row))! }));
}

export function cohort(rows: AnswerPoint[], brand: string, limits: Limits) {
  const current = rows.filter(row=>row.current);
  const eligible = current.filter(row=>row.choices || limits.goal==="all");
  const weighted = balance(eligible);
  const matched = weighted.filter(row=>{
    if (limits.goal==="all") return true;
    const choices = row.choices!;
    if (choices.includes(brand)) return false;
    if (limits.competitor && !choices.includes(limits.competitor)) return false;
    return limits.goal==="not_chosen" || choices.length>0;
  });
  const sample = {
    total:rows.length, eligible:eligible.length, unreviewed:current.filter(r=>!r.choices).length,
    recheck:rows.length-current.length, questions:distinct(eligible), groups:new Set(eligible.map(key)).size,
    matched:matched.length, without_external:0, matched_questions:distinct(matched),
  };
  return { sample,matched };
}

function groupSources(site: string, rows: Weighted[]) {
  const byUrl = new Map<string,number[]>();
  let without = 0;
  rows.forEach((row,i)=>{
    let external = false;
    for (const url of new Set(row.citations)) {
      if (isOwned(url,site)) continue;
      const indices = byUrl.get(url) ?? [];
      indices.push(i);
      byUrl.set(url,indices);
      external = true;
    }
    if (!external) without++;
  });
  return { byUrl,without };
}

function exclude(item: Candidate, pool: SourcePlan["pool"], limits: Limits) {
  if (limits.exclude_hosts.includes(item.host)) { pool.host_excluded++; return true; }
  if (item.days<limits.min_days) { pool.too_few_days++; return true; }
  if (item.cost==null && limits.max_cost!=null) {
    pool.missing_cost++;
    if (pool.unknown_examples.length<5) pool.unknown_examples.push(item.url);
    return true;
  }
  if (item.effort>limits.max_effort || (limits.max_cost!=null && item.cost!>limits.max_cost)) {
    pool.over_limit++;
    return true;
  }
  return false;
}

export function candidates(site: string, rows: Weighted[], inputs: PublisherInput[], limits: Limits) {
  const { byUrl,without } = groupSources(site,rows);
  const byCost = new Map(inputs.map(item=>[item.url,item]));
  const pool: SourcePlan["pool"] = { external:byUrl.size, host_excluded:0, too_few_days:0, missing_cost:0,
    over_limit:0, eligible:0, unknown_examples:[] };
  const choices: Candidate[] = [];
  for (const [url,indices] of byUrl) {
    const input = byCost.get(url);
    const item = {
      url, host:new URL(url).hostname.replace(/^www\./,""),rows:indices,
      cost:input?.cost ?? null, effort:input?.effort ?? 3, estimated:!input,
      days:new Set(indices.map(i=>Math.floor(rows[i]!.observed_at/86400))).size,
      weight:indices.reduce((sum,i)=>sum+rows[i]!.weight,0),
    };
    if (!exclude(item,pool,limits)) choices.push(item);
  }
  choices.sort((a,b)=>b.weight-a.weight || a.effort-b.effort || a.url.localeCompare(b.url));
  pool.eligible = choices.length;
  return { choices:choices.slice(0,1000),pool,without };
}
