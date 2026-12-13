import type { Match } from "./discovery-model";
import type { Provider } from "./model";
import { propertiesFor, siteRoot, webAddress } from "./validate";

export type Listing = { provider: Provider; property: string; evidence: string; stream?: string; uncertain?: boolean };
export type Candidates = Map<string, Match[]>;

function normalize(listing: Listing) {
  const { provider, property, stream } = listing;
  if (!property || property.trim() !== property) return;
  const domain = provider === "gsc" && property.startsWith("sc-domain:");
  const url = webAddress(domain ? "https://" + property.slice(10) : stream || property);
  const root = siteRoot(url.hostname);
  propertiesFor({ [provider]: property }, root);
  if (provider === "ga4" && !stream) return;
  if (url.protocol !== "https:") return;
  const basis = domain ? "domain" : stream ? "stream" : provider === "cloudflare" ? "zone" :
    property === root ? "origin" : "prefix";
  return { root, domain, basis } as const;
}

function add(map: Candidates, root: string, match: Match) {
  const existing = map.get(root) ?? [];
  if (existing.some(m => m.provider === match.provider && m.property === match.property)) return;
  if (existing.length < 40) existing.push(match);
  map.set(root, existing);
}

function suggest(matches: Match[]) {
  for (const item of matches) {
    if (item.suggested && matches.some(m => m !== item && m.provider === item.provider && m.basis === item.basis))
      item.suggested = false;
    if (item.basis === "domain" && matches.some(m => m.provider === "gsc" && m.basis === "origin")) item.suggested = false;
  }
  matches.sort((a, b) => Number(b.suggested) - Number(a.suggested) || a.property.localeCompare(b.property));
}

export function matchSites(listings: Listing[], roots: string[] = []): Candidates {
  const candidates: Candidates = new Map(roots.map(root => [root, []]));
  const parents = new Map<string, Match[]>();
  for (const listing of listings) {
    let item;
    try { item = normalize(listing); } catch { continue; }
    if (!item) continue;
    const { provider, property, evidence } = listing;
    const match = { provider, property, evidence, basis: item.basis, suggested: !listing.uncertain && item.basis !== "prefix" };
    if (!roots.length || candidates.has(item.root)) add(candidates, item.root, match);
    if (item.domain || provider === "cloudflare") add(parents, item.root, { ...match, basis: "parent", suggested: false });
  }
  for (const [root, matches] of candidates) {
    const labels = new URL(root).hostname.split(".");
    while (labels.length > 2) {
      labels.shift();
      const broader = parents.get("https://" + labels.join(".") + "/");
      for (const match of broader ?? []) add(candidates, root, { ...match });
    }
    suggest(matches);
  }
  return candidates;
}
