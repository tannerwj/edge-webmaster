import type { Observation, Outcome } from "./model";

export const RULES = {
  missing: ["hold", "Indexable page missing", "Check the complete export, route list and any intentional move before publishing."],
  server: ["hold", "Server or rate-limit response", "Repeat the request, check availability and determine who else receives this response."],
  lost: ["hold", "Indexable URL stopped serving content", "Check the release route, response, redirect plan and intended indexing state."],
  hidden: ["hold", "Indexable page carries noindex", "Check the rendered robots tag and X-Robots-Tag header before publishing."],
  disallowed: ["hold", "Indexable URL blocked from crawling", "Check applicable robots.txt rules with the intended crawler."],
  exposed: ["hold", "Expected noindex is absent", "Verify the intended exclusion and response headers. Protect confidential content with access controls."],
  loop: ["hold", "Redirect loop", "Trace the repeated URL and point incoming links directly to the intended destination."],
  failed_target: ["hold", "Redirect ends at a failed URL", "Check the reported terminal response and choose a working destination."],
  no_redirect: ["hold", "Expected redirect missing", "Check routing and verify the intended destination."],
  empty_redirect: ["hold", "Redirect has no destination", "Return a valid Location header pointing to the intended URL."],
  mismatch: ["review", "Canonical differs from expectation", "Check the intended canonical against the rendered page, links and sitemap."],
  canonical_target: ["review", "Canonical points at an unavailable alternative", "Inspect the canonical destination and verify that it can serve as an indexable version."],
  canonical_loop: ["review", "Conflicting canonical chain", "Choose a single preferred version and point each alternate directly to it."],
  target: ["review", "Redirect differs from the planned destination", "Compare the first redirect with the destination saved in the inventory."],
  temporary: ["review", "Temporary redirect", "Confirm the move is temporary before selecting a redirect status."],
  chain: ["review", "Multiple redirects", "Check whether the first hop can go directly to the final page."],
  outside: ["review", "Redirect leaves the website", "Verify that the new host and scheme are intentional."],
  unexpected: ["review", "Retired page returned a different status", "Check whether the URL should be restored, redirected or served as 404 or 410."],
  inaccessible: ["review", "Crawler cannot read the exclusion", "Check whether the crawler can reach the noindex directive. A blocked URL can still appear in search."],
  sitemap: ["review", "Sitemap includes a conflicting URL", "Review excluded, redirected, alternate and unavailable URLs advertised in the sitemap."],
  title: ["review", "Page title is empty", "Check the rendered head and provide an accurate page title."],
  schema: ["review", "Structured data errors reported", "Read the validator output and confirm the markup describes visible content."],
  untracked: ["review", "Page has no saved intent", "Add its expected status to the inventory before relying on this check."],
  untested_target: ["incomplete", "Redirect destination untested", "Include each redirect target in a follow-up check."],
  unknown: ["incomplete", "Required checks missing", "Supply the status and relevant crawler, indexing or redirect observations."],
} as const;

export type Code = keyof typeof RULES;

export function outcome(codes: Code[]): Outcome {
  if (codes.some(c => RULES[c][0] === "hold")) return "hold";
  if (codes.some(c => RULES[c][0] === "review")) return "review";
  return codes.length ? "incomplete" : "clear";
}

export function moves(page: Observation) {
  return page.status !== null && [301,302,303,307,308].includes(page.status);
}

export function serves(page: Observation) {
  return page.status !== null && page.status >= 200 && page.status < 300 && ![204,205].includes(page.status);
}

export function priority(code: Code) {
  const severity = RULES[code][0];
  return severity === "hold" ? 94 : severity === "review" ? 66 : 38;
}
