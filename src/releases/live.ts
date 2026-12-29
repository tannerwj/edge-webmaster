import { operation, database, fail, type Steps } from "../effects/program";
import type { PageDetails } from "../pages/model";
import type { ToolCtx } from "../registry";
import type { ReportData } from "../signals/model";
import type { Finding } from "../signals/search";
import { nowSec } from "../util";
import type { Checked } from "./model";
import { priority, RULES } from "./rules";

interface Latest { check_id: string; observed_at: number; detail: string; stale: number }

function interpret({ check_id, observed_at, detail, stale }: Latest) {
  const p: Checked = JSON.parse(detail);
  const date = new Date(observed_at * 1000).toISOString().slice(0,10);
  const status = p.observed?.status ?? null;
  const info = { check_id, observed_at, stale: !!stale, outcome: p.outcome, status };
  const issues: Finding[] = stale ? [{
    kind: "release_retest", title: "Retest the live page", url: p.url, priority: 52,
    evidence: "A live check from " + date + " predates a recorded change, different intent or the 30-day window.",
    action: "Compare fresh observations with the saved release before relying on the old result.",
  }] : p.issues.map(code => ({
    kind: "release_" + code, title: RULES[code][1], priority: priority(code), action: RULES[code][2], url: p.url,
    evidence: "Live evidence from " + date + (status ? " · HTTP " + status : "") + " · Expected " + (p.expected?.expectation ?? "unrecorded"),
  }));
  if (!stale && p.unverified.length) issues.push({
    kind: "release_incomplete", title: "Verify earlier release issues", url: p.url, priority: 47,
    evidence: p.unverified.length + " prior findings lack a conclusive retest.",
    action: "Repeat the missing checks and compare the new evidence to this release.",
  });
  return { url: p.url, info, issues };
}

const latest = operation(function* (ctx: ToolCtx, site: string, exact: string = "") {
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `WITH edits AS (
       SELECT j.value AS url,MAX(c.occurred_at) AS occurred_at FROM site_changes c JOIN json_each(c.urls) j
       WHERE c.site_url=?1 AND c.occurred_at>=?3 AND (?2='' OR j.value=?2) GROUP BY j.value
     )
     SELECT p.check_id,p.observed_at,p.detail,
       (p.observed_at<?3 OR COALESCE(e.occurred_at,0)>p.observed_at OR COALESCE(i.modified_at,0)>p.observed_at
         OR i.expectation IS NOT (p.detail->>'$.expected.expectation') OR i.canonical IS NOT (p.detail->>'$.expected.canonical')) AS stale
       FROM release_pages p LEFT JOIN site_pages i ON p.site_url=i.site_url AND p.url=i.url LEFT JOIN edits e ON e.url=p.url
       WHERE p.site_url=?1 AND p.stage='live' AND (?2='' OR p.url=?2)
         AND p.rowid=(SELECT x.rowid FROM release_pages x WHERE x.site_url=p.site_url AND x.stage='live' AND x.url=p.url
           ORDER BY x.observed_at DESC,x.rowid DESC LIMIT 1)
       ORDER BY p.observed_at DESC,p.url LIMIT 1001`,
  ).bind(site, exact, nowSec() - 30 * 86400).all<Latest>());
  return { rows: results.slice(0,1000).map(interpret), limited: results.length > 1000 };
});

export const applyLive = operation(function* (ctx: ToolCtx, site: string, exact: string, use: (url: string) => PageDetails | undefined) {
  const { rows, limited } = yield* latest(ctx, site, exact);
  for (const { url, info, issues } of rows) {
    const page = use(url);
    if (!page) continue;
    page.release = info;
    page.issues.push(...issues);
  }
  return limited;
});

export const releaseSnapshot = operation(function* (ctx: ToolCtx, site: string): Steps<ReportData> {
  const { rows, limited } = yield* latest(ctx, site);
  if (!rows.length) return yield* fail("Record a live release check first. Preview checks stay separate.");
  const active = rows.filter(r => !r.info.stale);
  const count = (key: string) => active.length ? active.filter(r => r.info.outcome === key).length : null;
  const findings = rows.flatMap(row => row.issues).sort((a,b) => b.priority - a.priority).slice(0,30);
  return {
    period: "Latest supplied live observations",
    coverage: (limited ? "Latest 1,000 URLs. " : "") + "Snapshots reuse supplied checks. Older observations and pages with changes or different intent need a retest. No site requests.",
    metrics: { pages: rows.length, retest: rows.length - active.length, blockers: count("hold"), review: count("review"), incomplete: count("incomplete") },
    findings, tables: { Pages: rows.map(({ url, info }) => ({
      page: url, result: info.stale ? "retest" : info.outcome, status: info.status,
      observed: new Date(info.observed_at * 1000).toISOString(), check: info.check_id,
    })) },
  };
});
