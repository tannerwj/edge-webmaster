import type { Args } from "../sites/store";
import { integer, sitePage, textField, webAddress } from "../sites/validate";
import { isRecord, OpError } from "../util";
import type { Manifest, Observation } from "./model";

function flag(value: unknown, field: string) {
  if (value == null) return null;
  if (typeof value !== "boolean") throw new OpError("Use true, false or null for " + field + ".");
  return value;
}

function address(site: string, input: unknown, external = false) {
  const raw = textField(input, "Public URL", 600, true);
  if (/[?#\\\s]/.test(raw) || raw.startsWith("//")) throw new OpError("Use public URLs without queries, fragments, whitespace or protocol-relative links.");
  const value = raw.startsWith("/") ? new URL(raw, site).href : raw;
  const result = external ? webAddress(value).href : sitePage(value, site);
  if (result.length > 600) throw new OpError("Public URLs may use at most 600 characters.");
  return result;
}

function destination(site: string, input: unknown) {
  if (input == null) return null;
  return input === "" ? "" : address(site, input, true);
}

function optionalNumber(value: unknown, min: number, max: number, label: string) {
  return value == null ? null : integer(value, min, max, label);
}

function observation(site: string, input: unknown): Observation {
  if (!isRecord(input)) throw new OpError("Supply a JSON object per observed page.");
  const page = {
    url: address(site, input.url),
    status: optionalNumber(input.status, 200, 599, "HTTP status"),
    noindex: flag(input.noindex, "noindex"),
    robots_allowed: flag(input.robots_allowed, "robots_allowed"),
    in_sitemap: flag(input.in_sitemap, "in_sitemap"),
    has_title: flag(input.has_title, "has_title"),
    schema_errors: optionalNumber(input.schema_errors, 0, 1000000, "Structured data errors"),
    canonical: destination(site, input.canonical),
    redirect: destination(site, input.redirect),
  };
  if (Object.keys(input).some(k => !Object.hasOwn(page,k))) throw new OpError("Unknown page field. Supply only public release observations.");
  if (page.redirect && (!page.status || page.status < 300 || page.status >= 400))
    throw new OpError("Only include redirect destinations for HTTP redirects.");
  return page;
}

export function normalizeManifest(site: string, args: Args): Manifest {
  const prefix = address(site, args.prefix ?? "/");
  if (!prefix.endsWith("/")) throw new OpError("Choose a directory prefix ending with a slash.");
  const complete = flag(args.complete, "complete") ?? false;
  if (!Array.isArray(args.pages) || args.pages.length > 200 || !args.pages.length)
    throw new OpError("Send 1–200 pages. Use a directory prefix for smaller complete checks.");
  const pages = args.pages.map(p => observation(site,p)).sort((a,b) => a.url.localeCompare(b.url));
  if (pages.some(p => !p.url.startsWith(prefix))) throw new OpError("Every observed URL must be inside the declared prefix.");
  if (new Set(pages.map(p => p.url)).size < pages.length) throw new OpError("Send one observation per distinct URL.");
  return { prefix, complete, pages };
}
