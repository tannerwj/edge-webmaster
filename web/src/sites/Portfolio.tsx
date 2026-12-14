import type { Portfolio, PortfolioItem } from "../../../src/signals/model";
import type { Provider } from "../../../src/sites/model";
import { CopyButton } from "../components/CopyButton";
import { Link } from "../components/nav";
import { labels, rootPath } from "./client";
import { quantity, when } from "./shared";

const queues = { all: "All sites", alerts: "Alerts", approvals: "Submissions", due: "Due reports", experiments: "Tests ready", failed: "Failed collections", active: "Opportunities", unreviewed: "Answers to review" };
export type Queue = keyof typeof queues;

export function matches(site: PortfolioItem, queue: Queue) {
  if (queue === "all") return true;
  const n = site[queue];
  return Array.isArray(n) ? n.length > 0 : n > 0;
}

export function Queues({ data, queue, select }: { data: Portfolio; queue: Queue; select: (q: Queue) => void }) {
  const task = "Call sites.portfolio({}) and follow the next cursor with after until complete. Rank the most urgent work across all permitted sites. Verify evidence with sites.get_brief and sites.get_context for the top candidates. Distinguish stale or missing data from measured declines. Suggest an owner, supporting evidence and a success metric for the top three actions. Read only.";
  return <>
    <div className="card-head">
      <p className="muted">Priorities on this page reflect the latest accessible reports.</p>
      <CopyButton value={task} label="Copy portfolio task" />
    </div>
    <div className="queue-options" role="group" aria-label="Filter priorities">
      {(Object.keys(queues) as Queue[]).map(key => <button key={key} className="ghost" aria-pressed={queue === key} onClick={() => select(key)}>
        <span>{queues[key]}</span><strong>{key === "all" ? data.sites.length : data.totals[key]}</strong>
      </button>)}
    </div>
  </>;
}

export function SiteCard({ item: s, compact }: { item: PortfolioItem; compact: boolean }) {
  const focus = s.focus;
  const sources = Object.keys(s.properties);
  return <article className="site-card">
    <div className="card-head">
      <Link className="site-id" href={rootPath(s.site_url)}><span className="avatar" aria-hidden="true">{s.name.slice(0, 1).toUpperCase()}</span>
        <div><strong>{s.name}</strong><small>{new URL(s.site_url).hostname}</small></div>
      </Link>
      {focus.priority > 0 && <span className={"pill " + (focus.priority >= 85 ? "pill-warn" : "pill-off")} title="Relative priority out of 100">{focus.priority}/100</span>}
    </div>
    <div className="site-focus">
      <Link href={rootPath(s.site_url, focus.page)}>{focus.title} →</Link>
      <small>{focus.reason}</small>
    </div>
    {!compact && <><div className="property-tags">
      {sources.map(key => <span key={key}>{labels[key as Provider]}</span>)}
      {!sources.length && <Link className="small" href={rootPath(s.site_url, "profile")}>Link a property</Link>}
    </div>
    <div className="portfolio-meta">
      <small>{s.active} open · {quantity(s.unreviewed, "answer")} pending</small>
      <small>{quantity(s.reports, "report")} · {s.monitors} monitored · {s.due.length} due</small>
      {s.approvals > 0 && <Link className="small" href={rootPath(s.site_url, "actions")}>{quantity(s.approvals, "submission")} to review →</Link>}
      {s.experiments > 0 && <small>{s.experiments} ready to measure</small>}
      {s.latest_report && <small>Last collection {when(s.latest_report)}</small>}
      {s.last_change && <small>Last change {when(s.last_change)}</small>}
    </div></>}
  </article>;
}
