import type { Candidate, Limits, Weighted } from "./model";

interface Basket {
  selected: Candidate[];
  union: Set<number>;
  weight: number;
  effort: number;
  cost: number;
  missing: number;
}

const empty = (): Basket=>({selected:[],union:new Set(),weight:0,effort:0,cost:0,missing:0});

function cents(value: number) {
  const rounded = Math.round(value*100);
  return rounded/100<value ? rounded+1 : rounded;
}

function fits(state: Basket, item: Candidate, cap: Limits) {
  if (state.effort+item.effort>cap.max_effort) return false;
  if (cap.max_cost!=null && (item.cost==null || state.cost+cents(item.cost)>Math.round(cap.max_cost*100))) return false;
  return !cap.one_per_host || state.selected.every(other=>other.host!==item.host);
}

export function marginal(seen: Set<number>, item: Candidate, rows: Weighted[]) {
  return item.rows.reduce((n,i)=>seen.has(i) ? n : n+rows[i]!.weight,0);
}

function include(state: Basket, item: Candidate, weight: number): Basket {
  const union = new Set(state.union);
  for (const i of item.rows) union.add(i);
  return {
    union,selected:[...state.selected,item],weight:state.weight+weight,effort:state.effort+item.effort,
    cost:state.cost+cents(item.cost ?? 0),missing:state.missing+Number(item.cost==null),
  };
}

function prefer(a: Basket, b: Basket) {
  if (Math.abs(a.weight-b.weight)>1e-10) return a.weight>b.weight;
  if (a.effort!==b.effort) return a.effort<b.effort;
  if (a.missing!==b.missing) return a.missing<b.missing;
  if (a.cost!==b.cost) return a.cost<b.cost;
  return a.selected.length<b.selected.length;
}

function exact(choices: Candidate[], rows: Weighted[], cap: Limits) {
  let best = empty();
  function visit(start: number, state: Basket) {
    if (prefer(state,best)) best = state;
    if (state.selected.length===cap.max_sources) return;
    for (let i=start;i<choices.length;i++) {
      const item = choices[i]!;
      if (!fits(state,item,cap)) continue;
      const gain = marginal(state.union,item,rows);
      if (gain) visit(i+1,include(state,item,gain));
    }
  }
  visit(0,empty());
  return best;
}

function nextItem(state: Basket, choices: Candidate[], rows: Weighted[], cap: Limits, efficient: boolean) {
  let winner: Candidate | undefined;
  let score = 0;
  for (const item of choices) {
    if (!fits(state,item,cap)) continue;
    const gain = marginal(state.union,item,rows);
    if (!gain) continue;
    const cost = cap.max_cost ? cents(item.cost!)/Math.round(cap.max_cost*100) : 0;
    const value = efficient ? gain/(item.effort/cap.max_effort+1/cap.max_sources+cost) : gain;
    if (value>score) {
      winner = item;
      score = value;
    }
  }
  return winner;
}

function prune(state: Basket, rows: Weighted[]) {
  const rest = state.selected.slice().sort((a,b)=>b.effort-a.effort || (b.cost ?? Infinity)-(a.cost ?? Infinity));
  for (const item of rest) {
    const others = state.selected.filter(i=>i!==item);
    const union = new Set(others.flatMap(i=>i.rows));
    if (union.size!==state.union.size) continue;
    state = others.reduce((basket,x)=>include(basket,x,marginal(basket.union,x,rows)),empty());
  }
  return state;
}

function greedy(choices: Candidate[], rows: Weighted[], cap: Limits, efficient: boolean) {
  let state = empty();
  while (state.selected.length<cap.max_sources) {
    const next = nextItem(state,choices,rows,cap,efficient);
    if (!next) break;
    state = include(state,next,marginal(state.union,next,rows));
  }
  return prune(state,rows);
}

export function selectPlan(items: Candidate[], rows: Weighted[], limits: Limits) {
  if (items.length<=12) return { result:exact(items,rows,limits),strategy:"exact" as const };
  const byGain = greedy(items,rows,limits,false);
  const efficient = greedy(items,rows,limits,true);
  return { result:prefer(efficient,byGain) ? efficient : byGain,strategy:"greedy" as const };
}
