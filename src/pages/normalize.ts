import { choice, integer, listField, sitePage, textField, webAddress } from "../sites/validate";
import { isRecord, OpError } from "../util";
import { EXPECTATIONS } from "./model";

export function internalLink(value: string, site: string) {
  if (value.startsWith("/") && !value.startsWith("//")) value = new URL(value, site).href;
  return sitePage(value.split("#")[0], site);
}

function pageLinks(raw: unknown, site: string, url: string) {
  const values = listField(raw, "internal links", 250, 2048);
  return [...new Set(values.map(v => internalLink(v, site)))].filter(link => link !== url).sort();
}

export function normalizePage(value: unknown, site: string, observed: number) {
  const item = typeof value === "string" ? { url: value } : value;
  if (!isRecord(item)) throw new OpError("Each page must be an object with a URL.");
  const url = sitePage(item.url, site);
  const hash = textField(item.content_hash, "Content SHA-256", 64).toLowerCase();
  if (hash && !/^[a-f0-9]{64}$/.test(hash)) throw new OpError("Supply the content SHA-256 digest as 64 hexadecimal digits.");
  const canonical = textField(item.canonical, "Canonical URL", 2048);
  const timestamp = item.modified_at == null ? null : integer(item.modified_at, 1, observed + 300, "Modification time");
  const links = pageLinks(item.links, site, url);
  return {
    url, title: textField(item.title, "Title", 300), topic: textField(item.topic, "Topic", 150),
    expectation: choice(item.expectation ?? "index", EXPECTATIONS),
    canonical: canonical ? webAddress(canonical, "canonical URL").href : "",
    evidence: listField(item.evidence, "firsthand evidence", 10, 500), content_hash: hash, modified_at: timestamp,
    intent: integer(item.intent ?? 3, 1, 5, "Intent"), links_known: Number(item.links !== undefined), links,
    revision: item.revision == null ? null : integer(item.revision, 0, 1e9, "Revision"),
    add_only: Number(Object.keys(item).every(key => key === "url")),
  };
}
