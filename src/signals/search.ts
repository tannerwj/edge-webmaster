import { isRecord, str } from "../util";

interface SearchMetrics {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
}

export interface SearchRow extends SearchMetrics {
  page: string;
  query: string;
}

export interface Finding {
  kind: string;
  title: string;
  evidence: string;
  action: string;
  priority: number;
  url?: string;
  query?: string;
  related_url?: string;
}

export function searchMetrics(row: unknown): SearchMetrics | null {
  if (!isRecord(row) || typeof row.clicks !== "number" || typeof row.impressions !== "number") return null;
  return {
    clicks: row.clicks, impressions: row.impressions,
    ctr: row.impressions ? row.clicks / row.impressions : 0,
    position: typeof row.position === "number" && row.position > 0 ? row.position : null,
  };
}

export function searchRows(rows: unknown[], layout: "query" | "page" | "query-page") {
  const out: SearchRow[] = [];
  for (const row of rows) {
    const metrics = searchMetrics(row);
    if (!metrics || !isRecord(row) || !Array.isArray(row.keys)) continue;
    const query = layout === "page" ? "" : str(row.keys[0]).trim();
    const page = layout === "query" ? "" : str(row.keys[layout === "page" ? 0 : 1]);
    if ((layout !== "page" && !query) || (layout !== "query" && !page)) continue;
    out.push({ query, page, ...metrics });
  }
  return out;
}

const pct = (n: number) => (100 * n).toFixed(1) + "%";

// Rank observed scale, not projected revenue. An order of magnitude adds 15 points.
function priority(scale: number, base = 20) {
  return Math.min(100, Math.round(base + Math.log10(1 + Math.max(0, scale)) * 15));
}

function band(position: number) {
  return position < 2 ? 1 : position < 4 ? 2 : position < 7 ? 4 : position < 11 ? 7 : 11;
}

type PeerGroup = { clicks: number; impressions: number; count: number };

function peerGroups(rows: SearchRow[]) {
  const groups = new Map<number, PeerGroup>();
  for (const row of rows) {
    if (row.position === null || row.position > 15) continue;
    const id = band(row.position);
    const group = groups.get(id) ?? { clicks: 0, impressions: 0, count: 0 };
    group.clicks += row.clicks;
    group.impressions += row.impressions;
    group.count++;
    groups.set(id, group);
  }
  return groups;
}

function queryFinding(row: SearchRow, peers?: PeerGroup): Finding | null {
  const { query, page, clicks, impressions, position, ctr } = row;
  if (position === null || position > 15) return null;
  const available = peers ? peers.impressions - impressions : 0;
  const baseline = peers && peers.count >= 4 && available >= 200 ? (peers.clicks - clicks) / available : 0;
  const common = { query, url: page || undefined };
  if (baseline > 0 && ctr < baseline * 0.6 && impressions * (baseline - ctr) >= 5) {
    return { ...common, kind: "ctr_gap", title: "Review the search snippet",
      priority: priority(impressions * (baseline - ctr), 45),
      evidence: `${impressions} impressions at position ${position.toFixed(1)}. CTR ${pct(ctr)} vs ${pct(baseline)} for other sampled rows in this position band.`,
      action: "Check intent, brand mix and device differences. Test a clearer title or description and compare CTR at similar positions." };
  }
  if (position < 4) return null;
  return { ...common, kind: "near_page_one", title: "Improve an existing result",
    priority: priority(impressions),
    evidence: `${clicks} clicks from ${impressions} impressions. Average position ${position.toFixed(1)}, CTR ${pct(ctr)}.`,
    action: "Check the intent and the current landing page. Strengthen the answer or its internal links, then compare clicks and position." };
}

function queryFindings(rows: SearchRow[], min: number) {
  const groups = peerGroups(rows);
  const findings: Finding[] = [];
  for (const row of rows) {
    if (row.impressions < min || !row.position) continue;
    const item = queryFinding(row, groups.get(band(row.position)));
    if (item) findings.push(item);
  }
  return findings;
}

function overlappingPages(rows: SearchRow[], min: number) {
  const byQuery = new Map<string, SearchRow[]>();
  for (const row of rows) {
    if (!row.page || !row.query || row.impressions < min) continue;
    const group = byQuery.get(row.query) ?? [];
    group.push(row);
    byQuery.set(row.query, group);
  }
  const findings: Finding[] = [];
  for (const [query, group] of byQuery) {
    const [a, b] = group.sort((x, y) => y.impressions - x.impressions);
    if (!a || !b || a.page === b.page || b.impressions < a.impressions * 0.25) continue;
    findings.push({ kind: "overlap", title: "Check competing landing pages", query, url: a.page, related_url: b.page,
      priority: priority(b.impressions, 25),
      evidence: `Two pages appear for this query with ${a.impressions} and ${b.impressions} impressions. They may serve different needs.`,
      action: "Compare each page’s intent, canonical and internal links. Consolidate only if they truly duplicate the same answer." });
  }
  return findings;
}

function decliningPages(current: SearchRow[], previous: SearchRow[]) {
  const then = new Map(previous.map(row => [row.page, row]));
  const findings: Finding[] = [];
  for (const row of current) {
    const before = then.get(row.page);
    if (!before || before.clicks < 20) continue;
    const lost = before.clicks - row.clicks;
    if (lost < 8 || lost / before.clicks < 0.2) continue;
    findings.push({ kind: "decay", title: "Investigate a drop in clicks", url: row.page,
      priority: priority(lost, 45),
      evidence: `${before.clicks} → ${row.clicks} clicks (down ${pct(lost / before.clicks)}). Impressions ${before.impressions} → ${row.impressions}.`,
      action: "Check release history, search demand, index status and seasonality before editing the page. Compare equivalent days." });
  }
  return findings;
}

export function findOpportunities(queries: SearchRow[], pages: SearchRow[], previous: SearchRow[], min: number, limit: number) {
  const all = [...queryFindings(queries, min), ...overlappingPages(queries, min), ...decliningPages(pages, previous)];
  const counts: Record<string, number> = {};
  for (const f of all) counts[f.kind] = (counts[f.kind] ?? 0) + 1;
  const sorted = all.sort((a, b) => b.priority - a.priority || a.title.localeCompare(b.title));
  const best = new Map<string, Finding>();
  for (const item of sorted) if (!best.has(item.kind)) best.set(item.kind, item);
  const findings = Array.from(new Set([...best.values(), ...sorted])).slice(0, limit).sort((a, b) => b.priority - a.priority);
  return { counts, findings };
}
