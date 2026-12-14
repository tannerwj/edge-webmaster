import { useState } from "react";
import { RESULTS, type ExposedPage, type Outcome, type Release, type ReleaseView } from "../../../src/releases/model";
import { RULES } from "../../../src/releases/rules";
import { SOURCES } from "../../../src/signals/model";
import { CopyButton } from "../components/CopyButton";
import { Link } from "../components/nav";
import { pagePath, rootPath, useData } from "../sites/client";
import { formatNumber, pretty } from "../sites/Numbers";
import { Pages, Progress, quantity, when } from "../sites/shared";

export function Badge({ outcome }: { outcome: Outcome }) {
  const style = outcome === "clear" ? "pill-ok" : outcome === "incomplete" ? "pill-off" : "pill-warn";
  return <span className={"pill " + style}>{pretty(outcome)}</span>;
}

function Score({ item }: { item: ExposedPage }) {
  const m = item.metrics;
  const rows = Object.entries(m).filter(([,v]) => v != null);
  return rows.length > 0 && <p className="small muted">{rows.map(([k,v]) => pretty(k) + " " + formatNumber(k, v)).join(" · ")}</p>;
}

function Evidence({ item, site }: { item: ExposedPage; site: string }) {
  const { observed: seen, expected: saved } = item;
  const status = !seen ? "Missing from export" : seen.status ? "HTTP " + seen.status : "Status unknown";
  return <article className="finding">
    <div className="card-head">
      <Link href={pagePath(site, item.url)}>{item.url.slice(site.length - 1)}</Link><Badge outcome={item.outcome} />
    </div>
    <small>{status} · {saved ? "Expected " + saved.expectation : "Untracked"}</small>
    {item.issues.map(code => <p key={code}><strong>{item.added.includes(code) && "New · "}{RULES[code][1]}</strong> · {RULES[code][2]}</p>)}
    {item.resolved.length > 0 && <p className="result-ok">Resolved · {item.resolved.map(c => RULES[c][1]).join(", ")}</p>}
    {item.unverified.length > 0 && <p>Still unverified · {item.unverified.map(c => RULES[c][1]).join(", ")}</p>}
    <Score item={item} />
    <details><summary>Supplied evidence</summary>
      {seen && <ul>{Object.entries(seen).filter(([key]) => key !== "url").map(([key, value]) =>
        <li key={key}>{pretty(key)} · {value == null ? "Unknown" : value === "" ? "Absent" : String(value)}</li>)}</ul>}
      {saved ? <small>Inventory revision {saved.revision} · Intent {saved.intent}/5 · Canonical {saved.canonical || "unspecified"}</small> :
        <small>No inventory record at the time of the check.</small>}
    </details>
    {item.outcome !== "clear" && <p className="small"><Link href={rootPath(site,"tasks/new?url=" + encodeURIComponent(item.url))}>Create page task →</Link></p>}
  </article>;
}

function Compare({ check: c }: { check: Release }) {
  return <div className="task-context">
    <Link href={rootPath(c.site_url,"releases/" + c.baseline_id)}>Comparison baseline</Link>
    <p>{quantity(c.compared,"paired page")} · {quantity(c.not_retested,"baseline page")} omitted · {quantity(c.added,"new issue")} · {c.resolved} resolved · {c.unverified} unverified</p>
    <small>Only paired pages count toward changes. A missing observation cannot confirm a fix.</small>
  </div>;
}

export function Result({ data, outcome = "", change }: { data: ReleaseView; outcome?: string; change?: (key: string) => void }) {
  const c = data.check;
  return <section className="card">
    <div className="card-head"><h2>{c.id ? c.label : "Unsaved check"}</h2><Badge outcome={c.outcome} /></div>
    <p className="muted">{pretty(c.stage)} · {when(c.observed_at)} · {quantity(c.supplied,"observation")} · {c.complete ? "Complete" : "Partial"} · {c.prefix.slice(c.site_url.length - 1)}</p>
    {c.change_id && <Link href={rootPath(c.site_url, "changes?id=" + c.change_id)}>View recorded change →</Link>}
    {c.baseline_id && <Compare check={c} />}
    <div className="queue-options" role="group" aria-label="Filter release results">
      {(["",...RESULTS] as const).map(k => <button key={k} className="ghost" disabled={!change} aria-pressed={outcome === k} onClick={() => change?.(k)}>
        <span>{k ? pretty(k) : "All pages"}</span><strong>{k ? c[k] : c.pages}</strong></button>)}
    </div>
    <details>
      <summary>Coverage and metric dates</summary>
      <p className="muted">{data.coverage}</p>
      {data.reports.map(r => <small key={r.source}>{SOURCES[r.source].name} · {r.period} · saved {when(r.captured_at)}</small>)}
    </details>
    {data.results.map(item => <Evidence key={item.url} item={item} site={c.site_url} />)}
    {!data.results.length && <p>No matching pages.</p>}
    {!c.id && data.next && <p>Showing the first {data.results.length} URLs. Save this check to browse all results.</p>}
    <div className="row">
      <CopyButton label="Copy results on this page" value={JSON.stringify(data,null,2)} />
      {c.id && <Link href={rootPath(c.site_url, "releases/new?baseline=" + c.id)}>Retest against this check →</Link>}
    </div>
  </section>;
}

export function Detail({ site, id }: { site: string; id: string }) {
  const [offset, set] = useState(0);
  const [outcome, choose] = useState("");
  const { data, error, reload } = useData<ReleaseView>("get_release", { site_url: site, id, offset, outcome, limit: 10 });
  const move = (n: number) => { set(n); window.scrollTo(0,0); };
  return <>
    <Link href={rootPath(site, "releases")}>← Release history</Link>
    {data ? <>
      <Result data={data} outcome={outcome} change={v => { choose(v); set(0); }} />
      <Pages offset={offset} next={data.next} change={move} step={10} />
    </> : <Progress error={error} retry={reload} />}
  </>;
}
