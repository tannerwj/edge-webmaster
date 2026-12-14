import type { Checked, Expected, Manifest, Observation } from "./model";
import { moves, outcome, priority, serves, type Code } from "./rules";

type Pages = Map<string, Observation>;

function redirects(site: string, first: Observation, pages: Pages) {
  const issues: Code[] = [];
  const seen = new Set<string>();
  let at = first;
  while (moves(at)) {
    if (seen.has(at.url)) return [...issues, "loop" as const];
    seen.add(at.url);
    if (at.redirect === null) return [...issues, "unknown" as const];
    if (!at.redirect) return [...issues, "empty_redirect" as const];
    if (!at.redirect.startsWith(site)) issues.push("outside");
    const next = pages.get(at.redirect);
    if (!next || !next.status) return [...issues, "untested_target" as const];
    if (moves(next)) issues.push("chain");
    at = next;
  }
  if (!serves(at)) issues.push("failed_target");
  return issues;
}

function checkCanonical(page: Observation, expectation: Expected, pages: Pages, issues: Code[]) {
  const expected = expectation.canonical || page.url;
  if (page.canonical === null && expectation.canonical) issues.push("unknown");
  if (page.canonical !== null && (page.canonical || page.url) !== expected) issues.push("mismatch");
  if (!page.canonical || page.canonical === page.url) return;
  const target = pages.get(page.canonical);
  if (!target) return;
  if (target.status && !serves(target) || target.noindex || target.robots_allowed === false) issues.push("canonical_target");
  if (target.canonical && target.canonical !== target.url) issues.push("canonical_loop");
}

function indexable(page: Observation, expectation: Expected, pages: Pages, issues: Code[]) {
  if (!serves(page)) { issues.push("lost"); return; }
  if (page.noindex) issues.push("hidden");
  if (page.robots_allowed === false) issues.push("disallowed");
  if (page.robots_allowed === null || page.noindex === null) issues.push("unknown");
  if (page.has_title === false) issues.push("title");
  if (page.schema_errors) issues.push("schema");
  checkCanonical(page, expectation, pages, issues);
}

function checkIntent(page: Observation, expected: Expected, pages: Pages, issues: Code[]) {
  switch (expected.expectation) {
    case "index": return indexable(page, expected, pages, issues);
    case "gone":
      if (page.status !== 404 && page.status !== 410) issues.push("unexpected");
      return;
    case "redirect":
      if (!moves(page)) issues.push("no_redirect");
      else if (page.status !== 301 && page.status !== 308) issues.push("temporary");
      if (expected.canonical && page.redirect && page.redirect !== expected.canonical) issues.push("target");
      return;
    case "noindex":
      if (!serves(page) || page.robots_allowed === false) issues.push("inaccessible");
      if (serves(page) && page.noindex === false) issues.push("exposed");
      if (page.noindex === null || page.robots_allowed === null) issues.push("unknown");
  }
}

function inspect(site: string, page: Observation | null, expected: Expected | null, pages: Pages): Code[] {
  if (!page) return ["missing"];
  const issues: Code[] = [];
  if (!expected) issues.push("untracked");
  if (page.status === null) return [...issues, "unknown"];
  if (page.status >= 500 || page.status === 429) issues.push("server");
  if (moves(page)) issues.push(...redirects(site, page, pages));
  if (expected) checkIntent(page, expected, pages, issues);
  const alternate = page.canonical && page.canonical !== page.url;
  if (page.in_sitemap && (alternate || !serves(page) || page.noindex || page.robots_allowed === false ||
      (expected && expected.expectation !== "index"))) issues.push("sitemap");
  return [...new Set(issues)].sort((a,b) => priority(b) - priority(a));
}

function checkedPage(code: Code, page: Observation, current: Checked, prior: Checked) {
  switch (code) {
    case "title": return page.has_title === true;
    case "schema": return page.schema_errors === 0;
    case "hidden": case "exposed": return page.noindex !== null;
    case "disallowed": case "inaccessible": return page.robots_allowed === true;
    case "mismatch": return page.canonical !== null && current.expected?.canonical === prior.expected?.canonical;
    case "canonical_target": case "canonical_loop": return page.canonical === page.url || page.canonical === "";
    case "lost": return true;
    default: return false;
  }
}

function checkedRoute(code: Code, page: Observation, current: Checked) {
  if (current.issues.includes("unknown") || current.issues.includes("untested_target")) return false;
  if (code === "unknown") return true;
  if (code === "unexpected") return page.status === 404 || page.status === 410;
  if (!moves(page)) return serves(page) && current.expected?.expectation === "index";
  return !!page.redirect && !current.issues.some(c => c === "failed_target" || c === "loop");
}

function verified(code: Code, current: Checked, prior: Checked) {
  const page = current.observed;
  if (code === "missing") return !!page?.status && serves(page);
  if (!page?.status) return false;
  if (code === "untracked") return !!current.expected;
  if (current.expected?.expectation !== prior.expected?.expectation) return false;
  if (code === "server") return true;
  if (code === "sitemap") return page.in_sitemap === false || (page.in_sitemap === true && page.canonical !== null && !current.issues.includes("unknown"));
  const route = ["loop","failed_target","no_redirect","empty_redirect","target","temporary","chain","outside","unexpected","untested_target","unknown"];
  if (route.includes(code)) return checkedRoute(code, page, current);
  return serves(page) && checkedPage(code, page, current, prior);
}

function compare(row: Checked, prior?: Checked) {
  if (!prior) return;
  row.compared = true;
  const pending = new Set([...prior.issues, ...prior.unverified]);
  row.added = row.issues.filter(code => !pending.has(code));
  for (const code of pending) {
    if (row.issues.includes(code)) continue;
    if (verified(code, row, prior)) row.resolved.push(code);
    else row.unverified.push(code);
  }
  if (row.unverified.length && row.outcome === "clear") row.outcome = "incomplete";
}

export function inspectRelease(site: string, input: Manifest, inventory: Expected[], baseline: Checked[]) {
  const pages = new Map(input.pages.map(p => [p.url, p]));
  const known = new Map(inventory.map(p => [p.url, p]));
  const previous = new Map(baseline.map(p => [p.url,p]));
  const urls = new Set(pages.keys());
  if (input.complete) for (const item of inventory) {
    if (item.expectation === "index" && item.url.startsWith(input.prefix)) urls.add(item.url);
  }
  return [...urls].map(url => {
    const expected = known.get(url) ?? null;
    const observed = pages.get(url) ?? null;
    const issues = inspect(site, observed, expected, pages);
    const row: Checked = { url, expected, observed, issues, outcome: outcome(issues), compared: false,
      added: [], resolved: [], unverified: [] };
    compare(row, previous.get(url));
    return row;
  });
}
