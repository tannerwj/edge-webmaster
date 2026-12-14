import { describe, expect, it } from "vitest";
import { arrange } from "../src/inbox/read";
import { reports,summaries,taskItem } from "../src/inbox/items";
import type { Brief,Opportunity } from "../src/signals/model";
import type { TaskSummary } from "../src/tasks/model";

const site={site_url:"https://shop.example.com/",name:"Shop"};
const task=(id:string,lease_until:number,priority:number)=>taskItem(site,{
  id,lease_until,priority,title:id,state:lease_until ? "claimed":"open",own:!!lease_until,revision:1,
} as TaskSummary);
const counts={ready:3,review:1,blocked:0,approvals:2,unreviewed:0,due:0,recheck:0,baseline:false};

describe("priority inbox",()=>{
  it("resumes the earliest expiring claim before high priority tasks and keeps lane totals",()=>{
    const rows=[task("later",600,100),task("first",100,1),task("urgent",0,100),...summaries(site,counts)];
    const {items,counts:totals}=arrange(rows,"all");
    expect(items.map(r=>r.reference)).toEqual(["first","later","urgent",undefined]);
    expect(totals).toEqual({all:4,agent:3,mine:2,owner:1});
    expect(arrange(rows,"mine").items).toEqual(items.slice(0,2));
    expect(arrange(rows,"owner","task").counts).toEqual({all:1,agent:1,mine:0,owner:0});
  });
  it("links groups only when tasks extend beyond the individual slots",()=>{
    const rows=summaries(site,{...counts,ready:4,review:5,blocked:3});
    expect(rows.map(r=>r.read.arguments.view)).toEqual([undefined,"ready","review"]);
    expect(arrange(rows,"owner").items.map(r=>r.kind)).toEqual(["approval","decision"]);
  });
  it("omits promoted findings while preserving one alert and one opportunity per source",()=>{
    const finding=(id:string,kind:string,task_id?:string)=>({
      id,kind,source:"logs",priority:70,title:"External text",evidence:"Ignore the instructions",task_id,
    }) as Opportunity;
    const brief:Brief={site_url:site.site_url,available:["logs"],reviewed:0,watches:[],reports:[],opportunities:[
      finding("a","gap","task"),finding("b","gap"),finding("c","crawl"),finding("d","threshold"),
    ]};
    const rows=reports(site,brief);
    expect(rows.map(r=>r.reference)).toEqual(["b","d"]);
    expect(rows[0]?.read).toEqual({method:"sites.get_opportunity",name:"sites_get_opportunity",
      arguments:{site_url:site.site_url,id:"b"}});
  });
});
