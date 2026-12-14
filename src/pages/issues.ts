import type { PageRecord, PageIssue, PageDetails, Inspection } from "./model";

export function localIssues(record: PageRecord, root: string, observedLinks: boolean) {
  const flags: PageIssue[] = [];
  if (record.broken) flags.push({
    kind: "retired_link", title: "Replace links to retired pages", priority: 86,
    evidence: record.broken + " internal link targets are marked gone in the inventory.",
    action: "Check the destination status and replace obsolete links with relevant working pages.",
  });
  if (record.expectation !== "index") return flags;
  if (record.duplicates) flags.push({
    kind: "duplicate_content", title: "Compare identical page content", priority: 76,
    evidence: record.duplicates + " other indexable URLs share this content hash.",
    action: "Check whether each URL needs a distinct page, a canonical or a redirect before consolidating anything.",
  });
  if (!record.incoming && record.url !== root && observedLinks) flags.push({
    kind: "internal_links", title: "Check internal discovery", priority: 37 + record.intent * 6,
    evidence: "No other page in the supplied link inventory points here. The inventory may be incomplete.",
    action: "Check the sitemap and navigation. Review related pages for a genuinely useful internal link.",
  });
  if (record.intent >= 4 && !record.evidence.length) flags.push({
    kind: "firsthand", title: "Verify firsthand evidence", priority: 44 + record.intent * 4,
    evidence: "This high-intent page has no firsthand evidence recorded in its inventory entry.",
    action: "Read the page. Record existing examples or add verified comparisons, measurements or product details where useful.",
  });
  return flags;
}

function canonicalIssue(check: Inspection, target: string): PageIssue[] {
  if (!check.canonical || check.canonical === target) return [];
  return [{
    kind: "canonical", title: "Check Google’s chosen canonical", priority: 79,
    evidence: "Expected " + target + ". Google selected " + check.canonical + ".",
    action: "Check redirects, duplicate content, canonical tags, sitemaps and internal links together.",
  }];
}

function googleIssues(check: Inspection, record: PageRecord, changed: number) {
  const issues: PageIssue[] = [];
  if (check.last_crawl && changed > check.last_crawl) return [{
    kind: "recrawl", title: "Check again after Google recrawls", priority: 55,
    evidence: "The last Google crawl predates the latest recorded page change.",
    action: "The stored index state may describe an earlier version. Verify the live page and inspect it again later.",
  }];
  if (record.expectation !== "index") {
    if (check.verdict === "PASS" && check.indexing === "INDEXING_ALLOWED") issues.push({
      kind: "unexpected_index", title: "Check the expected exclusion", priority: 68,
      evidence: "The inventory expects " + record.expectation + ". Google reports an indexable page.",
      action: "Confirm the intended status, response headers and current Search Console inspection.",
    });
    return issues;
  }
  if (check.verdict === "FAIL" || check.verdict === "NEUTRAL" || check.indexing.startsWith("BLOCKED_")) issues.push({
    kind: "indexing", title: "Verify an indexing gap", priority: 90,
    evidence: [check.verdict, check.coverage, check.indexing, check.fetch].filter(Boolean).join(" · "),
    action: "Check Google’s latest inspection against the live response and intended crawler directives.",
  });
  if (check.rich_results === "FAIL") issues.push({
    kind: "rich_results", title: "Review structured data", priority: 60,
    evidence: "Google reported a failed rich result check.",
    action: "Open the inspection report, identify the issue and validate the markup after any change.",
  });
  return [...issues, ...canonicalIssue(check, record.canonical || record.url)];
}

function httpIssues(page: PageDetails) {
  if (page.inventory?.expectation !== "index") return [];
  const metrics = page.metrics;
  const errors = metrics.http_server_errors ?? 0;
  const missing = metrics.http_missing ?? 0;
  if (errors < 3 && missing < 3) return [];
  return [{
    kind: "http_responses", title: "Check live HTTP responses", priority: errors >= 3 ? 86 : 77,
    evidence: "Cloudflare reported " + errors + " server errors and " + missing + " missing responses among " + metrics.http_requests + " requests for this path.",
    action: "Look up the latest complete hours. Check the release timeline and verify the live URL. Counts include bots, both protocols and all query variants.",
  }];
}

export function pageIssues(page: PageDetails, root: string, observedLinks: boolean) {
  const p = page.inventory;
  const issues = p ? localIssues(p, root, observedLinks) : [];
  issues.push(...page.issues, ...httpIssues(page));
  const changed = Math.max(page.latest_change ?? 0, p?.modified_at ?? 0);
  if (page.checks.gsc && p) issues.push(...googleIssues(page.checks.gsc, p, changed));
  const bing = page.checks.bing;
  const http = bing?.status ?? page.metrics.bing_http;
  if (http && http >= 400 && p?.expectation === "index" && !(bing?.last_crawl && changed > bing.last_crawl)) issues.push({
    kind: "bing_error", title: "Investigate a Bing crawl error", priority: 84,
    evidence: "Bing reported HTTP " + http + " for a page expected in search.",
    action: "Check the most recent Bing URL information and the current server response.",
  });
  if (page.metrics.crawler_errors && p?.expectation === "index") issues.push({
    kind: "crawler_errors", title: "Check crawler access", priority: 64,
    evidence: page.metrics.crawler_errors + " sampled requests from reported AI user agents received an error response.",
    action: "Compare intended bot access with observed responses. Deliberate blocks may be correct.",
  });
  if (!p && (page.metrics.key_events || page.metrics.cited_answers)) issues.push({
    kind: "missing_record", title: "Track a valuable page", priority: 52,
    evidence: "This URL has a recorded key event or answer citation, but no inventory entry.",
    action: "Confirm the intended canonical and include this URL in the next inventory export.",
  });
  return issues.sort((a, b) => b.priority - a.priority);
}
