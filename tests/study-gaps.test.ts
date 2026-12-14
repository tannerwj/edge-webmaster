import { describe,expect,it } from "vitest";
import { comparison,observation,type Sample } from "../src/studies/sensitivity";
import type { Question,Target } from "../src/studies/model";

const study={target_runs:1,minimum_days:1};
const question:Question={id:"q",question:"Which tools?",market:"",language:"",topic:"tools",active:1,intent:4};
const target:Target={engine:"Engine",model:"V",channel:"import"};
const sample=(day:number,chosen:number,samples:number,other:Partial<Sample>={}):Sample=>({
  day,prompt_id:"q",target:0,samples,ready:samples,leader:"",both:chosen,cited_only:0,
  chosen_only:0,chosen_id:chosen ? "chosen":null,gap_id:null,example_id:"day-"+day,...other,
});

describe("study recommendation gaps",()=>{
  it("partitions all four outcomes and counts competing choices only when the site is cited and the brand is absent",()=>{
    const result=observation(study,[
      sample(1,2,6,{cited_only:1,chosen_only:1}),
      sample(1,0,3,{leader:"A",cited_only:3}),
      sample(1,0,5,{leader:"B",cited_only:5}),
      sample(2,0,2,{leader:"A",cited_only:2}),
    ])!;
    expect(result).toMatchObject({days:2,samples:16,both:2,cited_only:11,chosen_only:1,neither:2,
      recommended:3,days_recommended:1,cited_but_lost:10,days_lost:2,leaders:[
        {name:"A",days:2,answers:5,answer_id:"day-1"},{name:"B",days:1,answers:5,answer_id:"day-1"}]});
    expect(result.without_day).toEqual({low:0,high:3/14});
  });
  it("excludes any incomplete or stale group and cannot infer a trend from a single day",()=>{
    expect(observation(study,[])).toBeNull();
    expect(observation(study,[sample(1,1,3,{ready:2})])).toBeNull();
    expect(observation({target_runs:4,minimum_days:1},[sample(1,1,2)])).toBeNull();
    expect(observation({target_runs:2,minimum_days:2},[sample(1,1,3),sample(1,2,2)])).toBeNull();
    const single=observation(study,[sample(1,0,3)])!;
    expect(single.without_day).toBeNull();
    expect(comparison(question,target,single,single)).toMatchObject({change:0,sensitive:null});
    expect(comparison(question,target,single,null)).toMatchObject({change:null,sensitive:null});
  });
  it("flags a tie broken by removal and retains an unambiguous direction across both periods",()=>{
    const prior=observation(study,[sample(1,1,2),sample(2,1,2)])!;
    const tied=observation(study,[sample(3,0,2),sample(4,2,2)])!;
    const gain=observation(study,[sample(3,2,3),sample(4,3,4)])!;
    expect(comparison(question,target,tied,prior)).toMatchObject({sensitive:true,change:0,change_without_day:{low:-.5,high:.5}});
    expect(comparison(question,target,gain,prior).sensitive).toBe(false);
    expect(comparison(question,target,prior,gain).sensitive).toBe(false);
  });
  it("matches explicit one-day recomputations with uneven sampling",()=>{
    const series=(n:number)=>Array.from({length:2+n%7},(_,i)=>{
      const size=1+(i*19+n*7)%17;
      return sample(i,(i*23+n*3)%(size+1),size);
    });
    const rate=(rows:Sample[],skip=-1)=>{
      const kept=rows.filter(r=>r.day!==skip);
      return kept.reduce((n,r)=>n+r.both,0)/kept.reduce((n,r)=>n+r.samples,0);
    };
    for (let i=1;i<=250;i++) {
      const a=series(i),b=series(i*5+1);
      const changes=[...a.map(r=>rate(a,r.day)-rate(b)),...b.map(r=>rate(a)-rate(b,r.day))];
      const result=comparison(question,target,observation(study,a)!,observation(study,b)!);
      expect(result.change_without_day).toEqual({low:Math.min(...changes),high:Math.max(...changes)});
      expect(result.sensitive).toBe(changes.some(d=>Math.sign(d)!==Math.sign(rate(a)-rate(b))));
    }
  });
});
