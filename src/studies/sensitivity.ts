import type { Gap,Limits,Observed } from "./gap-model";
import type { Question,StudySpec,Target } from "./model";

export interface Sample {
  prompt_id:string;
  target:number;
  day:number;
  leader:string;
  samples:number;
  ready:number;
  both:number;
  cited_only:number;
  chosen_only:number;
  gap_id:string|null;
  chosen_id:string|null;
  example_id:string;
}

interface Daily { samples:number; chosen:number; lost:number }
interface Lead { answers:number; days:Set<number>; answer_id:string }

function byDay(rows:Sample[]) {
  const days=new Map<number,Daily>();
  const leads=new Map<string,Lead>();
  for (const r of rows) {
    const day=days.get(r.day) ?? {samples:0,chosen:0,lost:0};
    days.set(r.day,day);
    day.samples+=r.samples;
    day.chosen+=r.both+r.chosen_only;
    if (!r.leader) continue;
    day.lost+=r.samples;
    const lead=leads.get(r.leader) ?? {answers:0,days:new Set<number>(),answer_id:r.example_id};
    lead.answers+=r.samples;
    lead.days.add(r.day);
    leads.set(r.leader,lead);
  }
  const leaders=[...leads].map(([name,v])=>({name,answers:v.answers,days:v.days.size,answer_id:v.answer_id}))
    .sort((a,b)=>b.answers-a.answers || b.days-a.days || a.name.localeCompare(b.name)).slice(0,3);
  return {daily:[...days.values()],leaders};
}

function omit(days:Daily[],samples:number,chosen:number):Limits|null {
  if (days.length<2) return null;
  const rates=days.map(day=>(chosen-day.chosen)/(samples-day.samples));
  return {low:Math.min(...rates),high:Math.max(...rates)};
}

export function observation(study:Pick<StudySpec,"target_runs"|"minimum_days">,rows:Sample[]):Observed|null {
  if (!rows.length || rows.some(r=>r.ready!==r.samples)) return null;
  const sum=(key:"samples"|"both"|"cited_only"|"chosen_only")=>rows.reduce((n,r)=>n+r[key],0);
  const samples=sum("samples");
  const {daily,leaders}=byDay(rows);
  if (samples<study.target_runs || daily.length<study.minimum_days) return null;
  const both=sum("both"),cited_only=sum("cited_only"),chosen_only=sum("chosen_only");
  const recommended=both+chosen_only;
  return {
    samples,days:daily.length,recommended,recommendation_rate:recommended/samples,
    days_recommended:daily.filter(d=>d.chosen>0).length,both,cited_only,chosen_only,neither:samples-recommended-cited_only,
    cited_but_lost:daily.reduce((n,d)=>n+d.lost,0),days_lost:daily.filter(d=>d.lost>0).length,
    leaders,example_id:leaders[0]?.answer_id ?? rows.find(r=>r.gap_id)?.gap_id ?? rows[0]!.example_id,
    chosen_id:rows.find(r=>r.chosen_id)?.chosen_id ?? null,without_day:omit(daily,samples,recommended),
  };
}

export function comparison(question:Question,target:Target,current:Observed,previous:Observed|null):Gap {
  const change=previous ? current.recommendation_rate-previous.recommendation_rate : null;
  const a=current.without_day;
  const b=previous?.without_day;
  const range=a && b && previous ? {
    low:Math.min(a.low-previous.recommendation_rate,current.recommendation_rate-b.high),
    high:Math.max(a.high-previous.recommendation_rate,current.recommendation_rate-b.low),
  } : null;
  const sensitive=range && change!==null ?
    Math.sign(range.low)!==Math.sign(change) || Math.sign(range.high)!==Math.sign(change) : null;
  return {question,target,current,previous,change,change_without_day:range,sensitive};
}
