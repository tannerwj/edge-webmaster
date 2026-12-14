import { useState } from "react";
import { frictionIssue } from "../../../src/clarity/normalize";
import type { DetailRow } from "../../../src/signals/model";
import { Link } from "../components/nav";
import { pagePath } from "./client";
import { DataTable, pretty, rate } from "./Numbers";

const keys = ["dead_click", "rage_click", "error_click", "script_error", "quick_back", "excessive_scroll"];

function TopPages({ site, rows, metric }: { site: string; rows: DetailRow[]; metric: string }) {
  const key = metric + "_rate";
  const sample = metric + "_sample";
  const ranked = rows.filter(row => Number(row[sample]) >= 20 && typeof row[key] === "number")
    .sort((a,b) => Number(b[key]) * Number(b[sample]) - Number(a[key]) * Number(a[sample])).slice(0,10);
  if (!ranked.length) return <p className="muted">No pages in this sample with at least 20 measured sessions for this metric.</p>;
  return <ul className="friction-list">{ranked.map(row => {
    const page = String(row.page);
    const issue = frictionIssue(row);
    const value = Number(row[key]);
    return <li key={page}>
      <div><Link href={pagePath(site, page)}>{page.slice(site.length - 1)}</Link>
        <small>{String(row[sample])} sessions{issue?.kind === "friction_" + metric ? " · " + issue.title : ""}</small>
      </div>
      <div><strong>{rate(value)}</strong><div className="rate-track"><span style={{ width: value * 100 + "%" }} /></div></div>
    </li>;
  })}</ul>;
}

export function Friction({ site, rows }: { site: string; rows: DetailRow[] }) {
  const [key, select] = useState("dead_click");
  return <>
    <div className="card-head"><h3>Sessions affected</h3>
      <select className="compact-select" aria-label="Friction indicator" value={key} onChange={e => select(e.target.value)}>
        {keys.map(k => <option key={k} value={k}>{pretty(k)}</option>)}
      </select></div>
    <small>Highest estimated number of affected sessions among the first {rows.length} pages. Bars show the percentage within each page’s sample.</small>
    <TopPages site={site} rows={rows} metric={key} />
    <details><summary>Page metrics and sample sizes</summary><DataTable rows={rows} /></details>
  </>;
}
