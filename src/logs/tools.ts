import { obj } from "../registry";
import { siteTool } from "../sites/definition";
import { BOT_NAMES, COUNTERS, FORMATS } from "./aggregate";
import { report } from "./report";
import { scope } from "./scope";
import { history,review } from "./store";

const text={type:"string"};
const number={type:"integer"};
const day={...text,description:"UTC date YYYY-MM-DD"};
const counts=Object.fromEntries(COUNTERS.map(k=>[k,number]));
const aggregate=obj({
  day,version:text,format:{...text,enum:FORMATS},complete:{type:"boolean"},
  totals:obj(counts,[...COUNTERS]),
  pages:{type:"array",items:obj({index:number,...counts},["index",...COUNTERS])},
  agents:{type:"array",items:obj({name:{...text,enum:BOT_NAMES},requests:number,errors:number},["name","requests","errors"])},
},["day","version","format","complete","totals","pages","agents"]);
const paging={limit:number,offset:number};

export const logTools=[
  siteTool("log_scope","Export the public inventory list for local server log aggregation. Join paths in order using next as offset and keep the same version. Up to 200 paths.",
    scope,paging),
  siteTool("preview_logs","Review one UTC day of numeric counts from the offline log reader. Never send raw logs, IPs, headers, queries or request paths. Uses log_scope page indexes.",
    (ctx,args)=>review(ctx,args,false),{aggregate},["aggregate"]),
  siteTool("import_logs","Save the exact preview_logs aggregate, revision and digest. A correction replaces the whole day for this site and retains history. No raw logs.",
    (ctx,args)=>review(ctx,args,true),{aggregate,digest:text,revision:number},["aggregate","digest","revision"],true),
  siteTool("list_log_days","List saved local server log summaries by UTC day. Provide day for its revision history. Use next as offset.",
    history,{...paging,day}),
  siteTool("log_report","Inspect aggregate server logs, reported user agents, AI referrer counts and errors by tracked page. Defaults to the latest imported day. Use next as offset.",
    report,{...paging,day,revision:number}),
];
