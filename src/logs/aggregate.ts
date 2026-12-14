// This file also runs offline in Node. Keep it independent of the Worker runtime.
export const FORMATS=["combined","json","cloudflare"] as const;
export type Format=typeof FORMATS[number];
export const BOT_NAMES=["OAI-SearchBot","GPTBot","ChatGPT-User","PerplexityBot","Perplexity-User","Claude-SearchBot","ClaudeBot","Claude-User","Googlebot","bingbot"] as const;
export type Bot=typeof BOT_NAMES[number];
export const COUNTERS=["requests","client_errors","server_errors","missing","denied","throttled","ai_requests","ai_errors","ai_referrals"] as const;
export type Counters=Record<typeof COUNTERS[number],number>;
export type ByBot={name:Bot;requests:number;errors:number};
export type ByPage=Counters & {index:number};
export interface Export {
  day:string;
  format:Format;
  complete:boolean;
  version:string;
  totals:Counters;
  pages:ByPage[];
  agents:ByBot[];
}
export interface Scope {site_url:string;version:string;paths:string[]}
interface Hit { host:string;at:string;method:string;path:string;status:number;agent:string;referrer:string }
const fields=()=>({requests:0,client_errors:0,server_errors:0,missing:0,denied:0,throttled:0,ai_requests:0,ai_errors:0,ai_referrals:0});
const known=new Map(BOT_NAMES.map(k=>[k.toLowerCase(),k]));
const agentPattern=new RegExp("(?:^|[^a-z0-9_-])("+BOT_NAMES.join("|")+")(?=$|[^a-z0-9_-])","i");
const referralHosts=new Set(["chatgpt.com","chat.openai.com","www.perplexity.ai","perplexity.ai","claude.ai","gemini.google.com","copilot.microsoft.com","chat.mistral.ai"]);
const months="jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

function extracted(value:unknown) { return typeof value==="string" ? value : ""; }

function apacheTime(raw:string) {
  const m=/^(\d\d)\/([A-Za-z]{3})\/(\d{4}):(\d\d:\d\d:\d\d) ([+-]\d\d)(\d\d)$/.exec(raw);
  if (!m) return "";
  const month=months.indexOf(m[2]!.toLowerCase())+1;
  return m[3]+"-"+String(month).padStart(2,"0")+"-"+m[1]+"T"+m[4]+m[5]+":"+m[6];
}

function combined(line:string,host:string):Hit|undefined {
  const match=/^\S+ \S+ \S+ \[([^\]]+)\] "(\S+) (\S+) HTTP\/[\d.]+" (\d{3}) (?:\d+|-) "((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)"$/.exec(line);
  if (!match) return;
  return {host,at:apacheTime(match[1]!),method:match[2]!,path:match[3]!,status:Number(match[4]),referrer:match[5]!,agent:match[6]!};
}

function jsonRow(line:string,cloudflare:boolean):Hit|undefined {
  let row;
  try { row=JSON.parse(line); } catch { return; }
  if (!row || typeof row!=="object") return;
  const get=(name:string,cf:string)=>extracted(row[cloudflare ? cf : name]);
  if (typeof row[cloudflare ? "ClientRequestUserAgent" : "user_agent"]!=="string" ||
    typeof row[cloudflare ? "ClientRequestReferer" : "referrer"]!=="string") return;
  return {host:get("host","ClientRequestHost").toLowerCase(),at:get("timestamp","EdgeStartTimestamp"),
    method:get("method","ClientRequestMethod"),path:get("path","ClientRequestPath"),status:cloudflare ? row.EdgeResponseStatus : row.status,
    agent:get("user_agent","ClientRequestUserAgent"),referrer:get("referrer","ClientRequestReferer")};
}

function dateKey(value:string) {
  if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return "";
  const ms=Date.parse(value);
  const date=Date.parse(value.slice(0,10));
  if (!Number.isFinite(ms) || !Number.isFinite(date) || new Date(date).toISOString().slice(0,10)!==value.slice(0,10)) return "";
  return new Date(ms).toISOString().slice(0,10);
}

function increment(row:Counters,status:number,ai:boolean,ref:boolean) {
  row.requests++;
  row.server_errors+=Number(status>=500);
  row.client_errors+=Number(status>=400 && status<500);
  row.missing+=Number(status===404);
  row.throttled+=Number(status===429);
  row.denied+=Number(status===401 || status===403);
  row.ai_requests+=Number(ai);
  row.ai_errors+=Number(ai && status>=400);
  row.ai_referrals+=Number(ref);
}

function requests(scope:Scope) {
  const positions=new Map(scope.paths.map((p,i)=>[p,i]));
  const pages=new Map<number,ByPage>();
  const agents=new Map<Bot,ByBot>();
  const totals=fields();

  function count(hit:Hit) {
    const token=agentPattern.exec(hit.agent)?.[1];
    const bot=token ? known.get(token.toLowerCase()) : undefined;
    if (bot) {
      const tally=agents.get(bot) ?? {name:bot,requests:0,errors:0};
      tally.requests++;
      tally.errors+=Number(hit.status>=400);
      agents.set(bot,tally);
    }
    const ai=!!bot && bot!=="Googlebot" && bot!=="bingbot";
    const source=URL.parse(hit.referrer);
    const ref=!!source && /^https?:$/.test(source.protocol) && referralHosts.has(source.hostname);
    increment(totals,hit.status,ai,ref);
    const index=positions.get(hit.path.split(/[?#]/,1)[0]!);
    if (index==null) return;
    const page=pages.get(index) ?? {index,...fields()};
    increment(page,hit.status,ai,ref);
    pages.set(index,page);
  }
  return {totals,pages,agents,count};
}

function processor(scope:Scope,day:string,format:Format) {
  if (!FORMATS.includes(format) || !day || dateKey(day+"T00:00:00Z")!==day) throw new Error("Use a valid UTC date and log format.");
  if (!Array.isArray(scope.paths) || scope.paths.length>200 || scope.paths.some(p=>typeof p!=="string" || !p.startsWith("/")) ||
    !/^[a-f0-9]{64}$/.test(scope.version)) throw new Error("Export the complete public page list first.");
  const hostname=new URL(scope.site_url).hostname;
  if ("total" in scope && scope.total!==scope.paths.length) throw new Error("Join every log_scope page in order first.");
  const stats={lines:0,invalid:0,other_host:0,other_day:0,other_method:0};
  const {count,totals,pages,agents}=requests(scope);
  function read(line:string) {
    if (!line) return;
    stats.lines++;
    const hit=line.length>65536 ? null : format==="combined" ? combined(line,hostname) : jsonRow(line,format==="cloudflare");
    if (!hit || !hit.host || !hit.method || !hit.path.startsWith("/") || !Number.isInteger(hit.status) || hit.status<200 || hit.status>599) {
      stats.invalid++;
      return;
    }
    if (hit.host!==hostname) { stats.other_host++; return; }
    const date=dateKey(hit.at);
    if (!date) { stats.invalid++; return; }
    if (date!==day) { stats.other_day++; return; }
    if (!["GET","HEAD"].includes(hit.method)) { stats.other_method++; return; }
    count(hit);
  }
  function finish():{aggregate:Export;stats:typeof stats} {
    return {aggregate:{day,format,complete:false,version:scope.version,totals,
      agents:[...agents.values()].sort((a,b)=>a.name.localeCompare(b.name)),
      pages:[...pages.values()].sort((a,b)=>a.index-b.index)},stats};
  }
  return {read,finish};
}

export async function summarize(chunks:AsyncIterable<Uint8Array>,scope:Scope,day:string,format:Format) {
  const data=new TextEncoder().encode(JSON.stringify([scope.site_url,scope.paths]));
  const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",data));
  if (Array.from(bytes,x=>x.toString(16).padStart(2,"0")).join("")!==scope.version)
    throw new Error("The page list is incomplete or reordered. Export it again.");
  const decoder=new TextDecoder();
  const counter=processor(scope,day,format);
  let extra="";
  for await (const part of chunks) {
    const pieces=(extra+decoder.decode(part,{stream:true})).split(/\r?\n/);
    extra=pieces.pop()!;
    if (extra.length>1048576) throw new Error("A log line exceeds 1 MB. Check the encoding and line breaks.");
    for (const line of pieces) counter.read(line);
  }
  counter.read(extra+decoder.decode());
  return counter.finish();
}
