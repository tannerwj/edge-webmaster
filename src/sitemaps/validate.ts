import type { Args } from "../sites/store";
import { choice, sitePage, textField } from "../sites/validate";
import { isRecord, OpError } from "../util";
import { KINDS, type Entry, type FileSpec } from "./model";

export function publicUrl(value:unknown, site:string) {
  const raw = textField(value,"Public URL",700,true);
  const parsed = sitePage(raw,site);
  if (parsed!==raw || /[?#@\\\s]|%40/i.test(raw) || new URL(raw).pathname.startsWith("//"))
    throw new OpError("Use an exact encoded public HTTPS URL without queries, contact details or fragments.");
  return raw;
}

export function directoryFor(value:unknown, site:string) {
  const raw = textField(value,"Directory",700) || "/";
  const full = publicUrl(raw.startsWith("/") ? site.slice(0,-1)+raw : raw,site);
  if (!full.endsWith("/")) throw new OpError("Use a directory ending in /.");
  return full;
}

function parseEntry(raw:unknown, site:string, directory:string, index:number): Entry {
  try {
    const item = typeof raw==="string" ? { url:raw } : raw;
    if (!isRecord(item)) throw new OpError("Supply an object with a URL.");
    const url = publicUrl(item.url,site);
    if (!url.startsWith(directory)) throw new OpError("This entry is outside the chosen directory.");
    const lastmod = textField(item.lastmod,"Last modification",48);
    if (lastmod && !/^[0-9TZ: +.-]+$/i.test(lastmod)) throw new OpError("Use an ISO date or date-time for lastmod.");
    return lastmod ? {url,lastmod} : {url};
  } catch (e) {
    throw new OpError("Entry "+(index+1)+". "+(e instanceof OpError ? e.message : "Check the URL and date."));
  }
}

export function fileFor(site:string, args:Args): FileSpec {
  const sitemap_url = publicUrl(args.sitemap_url,site);
  const kind = choice(args.kind ?? "urlset",KINDS);
  const directory = directoryFor(args.directory,site);
  if (args.complete!==undefined && typeof args.complete!=="boolean") throw new OpError("Use true or false for complete.");
  if (kind==="index" && (args.complete || directory!==site)) throw new OpError("A sitemap index lists files. Use the site root and leave complete off.");
  if (!Array.isArray(args.entries) || !args.entries.length || args.entries.length>1000)
    throw new OpError("Provide 1–1,000 entries. Check large files in smaller partial groups.");
  const entries = args.entries.map((v,i)=>parseEntry(v,site,directory,i));
  return {sitemap_url,kind,directory,complete:args.complete===true,entries};
}

export function dateValue(raw:string) {
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d))?$/;
  if (!iso.test(raw)) return null;
  const day = raw.slice(0,10);
  const plain = Date.parse(day);
  if (!Number.isFinite(plain) || new Date(plain).toISOString().slice(0,10)!==day) return null;
  const time = Date.parse(raw);
  return Number.isFinite(time) ? Math.floor(time/1000) : null;
}
