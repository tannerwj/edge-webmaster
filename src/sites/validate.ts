import { isRecord, OpError, str } from "../util";
import { PROVIDERS, QUESTION_STYLES, type Properties, type Profile, type Provider } from "./model";

export function textField(value: unknown, label: string, max = 200, required = false) {
  if (value !== undefined && typeof value !== "string") throw new OpError(`${label} must be text.`);
  const text = str(value).trim();
  if (required && !text) throw new OpError(`${label} is required.`);
  if (text.length > max || text.includes("\0")) throw new OpError(`${label} must use at most ${max} characters with no null bytes.`);
  return text;
}

export function listField(value: unknown, label: string, count = 20, max = 150) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > count) throw new OpError(`Use up to ${count} entries for ${label}.`);
  return [...new Set(value.map(v => textField(v, label, max, true)))];
}

export function choice<T extends string>(value: unknown, values: readonly T[]): T {
  const found = values.find(item => item === value);
  if (!found) throw new OpError(`Choose one of ${values.join(", ")}.`);
  return found;
}

export function integer(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max)
    throw new OpError(`${label} must be a whole number from ${min} to ${max}.`);
  return value;
}

export function webAddress(value: unknown, label = "URL") {
  const url = URL.parse(textField(value, label, 2048, true));
  if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i.test(url.hostname))
    throw new OpError(`Use an absolute HTTP or HTTPS ${label} with a domain and no credentials or port.`);
  return url;
}

export function siteRoot(value: unknown) {
  const input = textField(value, "Site", 270, true);
  const url = webAddress(input.includes("://") ? input : "https://" + input);
  if (url.protocol !== "https:" || url.href !== url.origin + "/")
    throw new OpError("Enter a domain or the HTTPS homepage without a path, query or fragment.");
  return url.href;
}

export function sitePage(value: unknown, site: string) {
  const url = webAddress(value);
  if (url.origin + "/" !== site || url.hash) throw new OpError("Use a URL on this exact site without a fragment.");
  return url.href;
}

function checkProperty(provider: Provider, input: string, site: string) {
  if (provider === "ga4") {
    const id = input.replace(/^properties\//, "");
    if (!/^\d{1,22}$/.test(id)) throw new OpError("Use a numeric GA4 property ID.");
    return id;
  }
  const domain = provider === "gsc" && input.startsWith("sc-domain:");
  const url = webAddress(domain ? "https://" + input.slice(10) : input, "property URL");
  const host = new URL(site).hostname;
  const parent = (domain || provider === "cloudflare") && host.endsWith("." + url.hostname);
  if (url.hostname !== host && !parent) throw new OpError("That property does not cover this hostname.");
  if (url.search || url.hash) throw new OpError("Remove the query and fragment from the property.");
  if (domain && input !== "sc-domain:" + url.hostname) throw new OpError("Use the exact sc-domain property.");
  if (provider === "clarity" && input !== site) throw new OpError("Clarity must match the exact site root.");
  if (provider === "indexnow" && input !== site) throw new OpError("IndexNow must match the exact site root.");
  if (provider === "cloudflare" && input !== "https://" + url.hostname + "/")
    throw new OpError("Use the exact HTTPS zone origin with its trailing slash.");
  return input;
}

export function propertiesFor(value: unknown, site: string): Properties {
  if (!isRecord(value)) throw new OpError("Properties must be an object.");
  const out: Properties = {};
  for (const [key, raw] of Object.entries(value)) {
    const provider = choice(key, PROVIDERS);
    const property = textField(raw, "Property", 512);
    if (property) out[provider] = checkProperty(provider, property, site);
  }
  return out;
}

export function profileFor(value: unknown): Profile {
  if (!isRecord(value)) throw new OpError("Profile must be an object.");
  return {
    question_style: choice(value.question_style ?? "commerce", QUESTION_STYLES),
    audience: textField(value.audience, "Audience", 700),
    offering: textField(value.offering, "Offering", 700),
    goal: textField(value.goal, "Goal", 500),
    market: textField(value.market, "Market"),
    topics: listField(value.topics, "topics", 30),
    competitors: listField(value.competitors, "competitors", 20, 80),
    aliases: listField(value.aliases, "aliases", 10, 80),
    facts: listField(value.facts, "verified facts", 20, 500),
  };
}
