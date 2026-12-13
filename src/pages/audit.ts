import type { ToolCtx } from "../registry";
import type { ReportData } from "../signals/model";
import { OpError } from "../util";
import { localIssues } from "./issues";
import { records } from "./records";

export async function inventorySnapshot(ctx: ToolCtx, site: string): Promise<ReportData> {
  const { rows, limited } = await records(ctx, site, 1000);
  if (!rows.length) throw new OpError("Send pages from a build or add URLs in Pages first.");
  const observedLinks = rows.filter(p => p.links_known).length;
  const pairs = rows.map(p => ({ p, flags: localIssues(p, site, observedLinks > p.links_known) }));
  const findings = pairs.flatMap(({ p, flags }) => flags.map(flag => ({ ...flag, url: p.url })))
    .sort((a, b) => b.priority - a.priority || a.url.localeCompare(b.url));
  const flagged = pairs.filter(item => item.flags.length);
  return {
    period: "Most recent inventory records",
    coverage: (limited ? "Latest 1,000 pages. " : "") + "Uses supplied page and link metadata. Unobserved links may exist. No crawling performed.",
    metrics: { pages: rows.length, flagged: flagged.length, link_sources: rows.filter(p => p.links_known).length,
      broken_links: rows.reduce((sum, p) => sum + p.broken, 0),
      duplicate_pages: rows.filter(p => p.duplicates && p.expectation === "index").length },
    tables: { "Flagged pages": flagged.slice(0, 100).map(({ p, flags }) => ({
      url: p.url, incoming: p.incoming, retired_targets: p.broken, issues: flags.map(f => f.title).join(", "),
    })) },
    findings: findings.slice(0, 30),
  };
}
