import { RESULTS, type Checked, type CheckSummary } from "./model";

export function summarize(pages: Checked[], previousCount: number): CheckSummary {
  const check: CheckSummary = {
    outcome: RESULTS.find(key => pages.some(p => p.outcome === key)) ?? "incomplete", supplied: 0, pages: pages.length,
    hold: 0, review: 0, incomplete: 0, clear: 0, missing: 0,
    compared: 0, added: 0, resolved: 0, unverified: 0, not_retested: previousCount,
  };
  for (const p of pages) {
    check[p.outcome]++;
    if (p.observed) check.supplied++;
    else check.missing++;
    if (p.compared) check.compared++;
    check.added += p.added.length;
    check.resolved += p.resolved.length;
    check.unverified += p.unverified.length;
  }
  check.not_retested -= check.compared;
  return check;
}
