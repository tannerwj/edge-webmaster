import { dayOffset } from "../signals/period";
import { choice, integer, textField } from "../sites/validate";
import { isRecord, OpError } from "../util";
import { BOT_NAMES, COUNTERS, FORMATS, type Counters, type Export } from "./aggregate";

function exact(value:unknown,allowed:readonly string[]) {
  if (!isRecord(value) || Object.keys(value).some(k=>!allowed.includes(k)))
    throw new OpError("Expected aggregate counts only. Do not submit log lines, paths, headers or visitor data.");
  return value;
}

export function logDay(raw:unknown) {
  const date=textField(raw,"Log day",10,true);
  if (!/^20\d\d-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) || dayOffset(date,0)!==date || date>new Date().toISOString().slice(0,10))
    throw new OpError("Use a valid UTC day through today.");
  return date;
}

const number=(value:unknown)=>integer(value,0,1e12,"Count");

function metrics(raw:unknown,page=false):Counters {
  const row=exact(raw,page ? [...COUNTERS,"index"] : COUNTERS);
  const c=Object.fromEntries(COUNTERS.map(k=>[k,number(row[k])])) as Counters;
  const errors=c.client_errors+c.server_errors;
  if (!c.requests || errors>c.requests || c.missing+c.denied+c.throttled>c.client_errors ||
    c.ai_requests>c.requests || c.ai_errors>Math.min(c.ai_requests,errors) || c.ai_referrals>c.requests ||
    c.ai_requests-c.ai_errors>c.requests-errors) throw new OpError("Check request, error and AI subtotals.");
  return c;
}

function pagesFor(raw:unknown,totals:Counters) {
  if (!Array.isArray(raw) || raw.length>200) throw new OpError("Use up to 200 page counts.");
  const pages=raw.map(page=>({index:integer(page?.index,0,199,"Page index"),...metrics(page,true)}));
  if (new Set(pages.map(p=>p.index)).size!==pages.length) throw new OpError("Duplicate page index.");
  for (const key of COUNTERS) if (pages.reduce((n,p)=>n+p[key],0)>totals[key])
    throw new OpError("Page counts exceed the site totals.");
  return pages.sort((a,b)=>a.index-b.index);
}

function agentsFor(raw:unknown,totals:Counters) {
  if (!Array.isArray(raw) || raw.length>BOT_NAMES.length) throw new OpError("Use the supported user-agent labels.");
  const agents=raw.map(item=>{
    const row=exact(item,["name","requests","errors"]);
    const requests=number(row.requests), errors=number(row.errors);
    if (!requests || errors>requests) throw new OpError("Check agent totals.");
    return { name:choice(row.name,BOT_NAMES),requests,errors };
  });
  if (new Set(agents.map(a=>a.name)).size!==agents.length) throw new OpError("Duplicate user-agent label.");
  const ai=agents.filter(a=>a.name!=="Googlebot" && a.name!=="bingbot");
  if (ai.reduce((n,a)=>n+a.requests,0)!==totals.ai_requests || ai.reduce((n,a)=>n+a.errors,0)!==totals.ai_errors ||
      agents.reduce((n,a)=>n+a.requests,0)>totals.requests ||
      agents.reduce((n,a)=>n+a.errors,0)>totals.server_errors+totals.client_errors) throw new OpError("Agent counts disagree with the site totals.");
  return agents.sort((a,b)=>a.name.localeCompare(b.name));
}

export function parseAggregate(value:unknown):Export {
  const data=exact(value,["format","day","version","totals","agents","pages","complete"]);
  const format=choice(data.format,FORMATS);
  const day=logDay(data.day);
  if (typeof data.complete!=="boolean" || (data.complete && day===new Date().toISOString().slice(0,10)))
    throw new OpError("Mark only finished UTC days with complete source coverage as complete.");
  const version=textField(data.version,"Page list version",64,true);
  const totals=metrics(data.totals);
  return {day,format,complete:data.complete,version,totals,agents:agentsFor(data.agents,totals),pages:pagesFor(data.pages,totals)};
}
