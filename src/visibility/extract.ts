import type { Site } from "../sites/model";
import { choice, listField, textField, webAddress } from "../sites/validate";
import { isRecord, OpError } from "../util";
import { SENTIMENTS, type Review } from "./model";

export function canonicalSource(raw: string) {
  const url = webAddress(raw, "citation");
  url.hash = "";
  const clean = [...url.searchParams].filter(([key]) => !/^(utm_.+|gclid|fbclid|msclkid)$/i.test(key));
  url.search = new URLSearchParams(clean).toString();
  return url.href;
}

export function extractCitations(answer: string, explicit?: unknown) {
  const supplied = listField(explicit, "citations", 100, 2048).map(canonicalSource);
  const found = new Set(supplied);
  for (const [link] of answer.matchAll(/https?:\/\/[^\s<>"'\][\x60]+/gi)) {
    let raw = link.replace(/[.,!?;:]+$/, "");
    while (raw.endsWith(")") && raw.split(")").length > raw.split("(").length) raw = raw.slice(0, -1);
    try { found.add(canonicalSource(raw)); } catch { continue; }
    if (found.size > 100) throw new OpError("An answer can contain up to 100 unique citations.");
  }
  return [...found];
}

function normalized(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export function hasPhrase(text: string, phrase: string) {
  const escaped = normalized(phrase).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!escaped) return false;
  return new RegExp("(^|[^\\p{L}\\p{N}])" + escaped + "(?=$|[^\\p{L}\\p{N}])", "u").test(normalized(text));
}

const withoutLinks = (text: string) => text.replace(/https?:\/\/[^\s<>]+/gi, " ");

export function mentions(site: Site, answer: string) {
  const prose = withoutLinks(answer);
  const own = [site.name, ...site.profile.aliases].some(name => hasPhrase(prose, name));
  return [...new Set([...(own ? [site.name] : []), ...site.profile.competitors.filter(name => hasPhrase(prose, name))])];
}

export function additionalNames(site: Site, answer: string, input: unknown) {
  const names = listField(input, "additional brands", 10, 80);
  const used = new Set([site.name, ...site.profile.aliases, ...site.profile.competitors].map(normalized));
  const text = withoutLinks(answer);
  for (const name of names) {
    if (used.has(normalized(name))) throw new OpError("This brand or alias is already included.");
    if (/[\n\r]/.test(name) || !hasPhrase(text, name)) throw new OpError("Add a brand name that appears in the answer text outside links.");
    used.add(normalized(name));
  }
  return names;
}

export function isOwned(url: string, root: string) {
  const host = new URL(url).hostname.replace(/^www\./, "");
  const site = new URL(root).hostname.replace(/^www\./, "");
  return host === site || host.endsWith("." + site);
}

function evidence(value: unknown, answer: string) {
  const quote = textField(value, "Supporting quote", 600, true);
  if (!normalized(answer).includes(normalized(quote))) throw new OpError("Evidence must be an exact excerpt from the answer.");
  return quote;
}

function objects(raw: unknown, max: number) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > max || !raw.every(isRecord)) throw new OpError(`Provide up to ${max} evidence entries.`);
  return raw;
}

export function reviewFor(raw: unknown, answer: string, brands: string[], facts: string[]): Review {
  if (!isRecord(raw) || !Array.isArray(raw.recommendations))
    throw new OpError("Review requires an ordered list of recommended brands. Use an empty list for none.");
  function brand(value: unknown) {
    const name = textField(value, "Brand", 100, true);
    const found = brands.find(b => normalized(b) === normalized(name));
    if (!found) throw new OpError("Use the name of a brand mentioned in the answer. Check the profile and its aliases.");
    return found;
  }
  const recommendations = [...new Set(listField(raw.recommendations, "recommended brands", 31, 100).map(brand))];
  const associations = objects(raw.associations, 31).map(item => ({
    brand: brand(item.brand), sentiment: choice(item.sentiment, SENTIMENTS),
    attributes: listField(item.attributes, "attributes", 12, 80),
    evidence: evidence(item.evidence, answer),
  }));
  if (new Set(associations.map(a => a.brand)).size !== associations.length) throw new OpError("Use one association per brand.");
  const issues = objects(raw.fact_issues, 20).map(item => ({
    fact: choice(item.fact, facts), claim: evidence(item.claim, answer),
  }));
  return { recommendations, associations, fact_issues: issues, note: textField(raw.note, "Review note", 1000) };
}
