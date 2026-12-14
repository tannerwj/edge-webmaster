import { publicUrl } from "../sitemaps/validate";
import { listField,profileFor,propertiesFor,siteRoot,textField } from "../sites/validate";
import { isRecord,OpError } from "../util";
import { promptFields } from "../visibility/prompt-fields";

function only(value:unknown,keys:string[],label:string) {
  if (!isRecord(value) || Object.keys(value).some(k=>!keys.includes(k)))
    throw new OpError(label+" accepts only "+keys.join(", ")+". Omit credentials.");
  return value;
}

function questionsFor(value:unknown=[]) {
  if (!Array.isArray(value) || value.length>100) throw new OpError("Use up to 100 buyer questions.");
  const entries=value.map(q=>promptFields(typeof q==="string" ? q :
    only(q,["question","topic","market","language","intent"],"Question")));
  const keys=entries.map(q=>JSON.stringify([q.question,q.market,q.language]));
  if (new Set(keys).size!==keys.length) throw new OpError("Repeat a question only for a different market or language.");
  return entries;
}

function parseSite(value:unknown) {
  const row=only(value,["name","site_url","profile","properties","pages","questions"],"Website");
  const site_url=siteRoot(row.site_url);
  const name=textField(row.name,"Name",100,true);
  const profile=profileFor(only(row.profile===undefined ? {} : row.profile,Object.keys(profileFor({})),"Profile"));
  const brand=new Set([name,...profile.aliases].map(v=>v.toLowerCase()));
  if (profile.competitors.some(c=>brand.has(c.toLowerCase()))) throw new OpError("A competitor matches this brand or an alias.");
  const properties=propertiesFor(only(row.properties===undefined ? {} : row.properties,
    ["gsc","ga4","cloudflare","bing","indexnow"],"Properties"),site_url);
  const paths=listField(row.pages,"pages",100,700);
  const pages=[...new Set(paths.map(p=>publicUrl(p.startsWith("/") ? site_url.slice(0,-1)+p : p,site_url)))];
  const questions=questionsFor(row.questions);
  return {site_url,name,profile,properties,pages,questions};
}

function parseEntry(value:unknown,index:number) {
  try { return parseSite(value); }
  catch (err) {
    if (err instanceof OpError) throw new OpError("Website "+(index+1)+". "+err.message);
    throw err;
  }
}

export function setupSites(input:unknown) {
  const {sites}=only(input,["sites"],"Import");
  if (!Array.isArray(sites) || !sites.length || sites.length>20) throw new OpError("Supply 1–20 websites.");
  const entries=sites.map(parseEntry);
  if (new Set(entries.map(v=>v.site_url)).size!==entries.length) throw new OpError("Use each website only once.");
  if (new TextEncoder().encode(JSON.stringify(entries)).length>120000) throw new OpError("Split this import into smaller groups.");
  return entries;
}

export type SetupSite=ReturnType<typeof parseSite>;
export interface SetupPlan {
  version:string;
  create:SetupSite[];
  skip:string[];
  notice:string;
}
export interface SetupReceipt {
  created:string[];
  skipped:string[];
  next:string;
}
