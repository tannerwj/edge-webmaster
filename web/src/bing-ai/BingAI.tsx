import { useState } from "react";
import { VIEWS, type BingAIReport, type DateRange, type ExportPeriod, type Import, type Kind, type Row } from "../../../src/bing-ai/model";
import type { RefreshResult } from "../../../src/signals/model";
import { Link } from "../components/nav";
import { pagePath, rootPath, useData, workspace, type Context } from "../sites/client";
import { DataTable, MetricsRow, count } from "../sites/Numbers";
import { Pages, Progress, quantity, useAction, when } from "../sites/shared";
import { ImportForm } from "./ImportForm";

interface History { periods: ExportPeriod[]; next: number | null }
interface Report extends BingAIReport { matched: Partial<Record<Kind, number>>; next: number | null }

const periodLabel = (item: DateRange) => item.start_date + " – " + item.end_date;

function Daily({ rows }: { rows: Row[] }) {
  const max = Math.max(0,...rows.map(r => r.citations));
  return <figure className="trend">
    <figcaption><strong>Reported daily citations</strong><small>Peak {count(max)}</small></figcaption>
    <div className="bars" role="img" aria-label="Citation counts for reported days on this page. Full values in the table below.">
      {rows.map(r => <span key={String(r.date)} title={r.date + " · " + count(r.citations)} style={{ height: 100 * r.citations / Math.max(1,max) + "%" }} />)}
    </div>
    <div className="axis"><span>{rows[0]?.date}</span><span>Reported days only</span><span>{rows.at(-1)?.date}</span></div>
  </figure>;
}

function Snapshot({ site }: { site: string }) {
  const save = useAction();
  const report = () => save.run(async () => {
    const result = await workspace<{ results: RefreshResult[] }>("refresh", { site_url: site, sources: ["bing_ai"] });
    if (result.results[0]?.error) throw new Error(result.results[0].error);
    return "Saved the latest period to Reports, Pages and Opportunities.";
  });
  return <>
    <button className="ghost btn-small" disabled={save.busy} onClick={() => void report()}>Save latest Bing AI report</button>
    {save.status}
  </>;
}

function Results({ site, period, latest }: { site: string; period: ExportPeriod; latest: boolean }) {
  const [kind, choose] = useState<Kind>(period.imports[0]!.kind);
  const [offset, setOffset] = useState(0);
  const [filter, setFilter] = useState("");
  const { data, error, reload } = useData<Report>("bing_ai_report", { site_url: site, kind, offset, limit: 50,
    start_date: period.start_date, end_date: period.end_date, search: filter });
  function change(key: Kind) { choose(key); setOffset(0); setFilter(""); }
  const current = period.imports.find(i => i.kind === kind);
  const rows = data?.tables[kind] ?? [];
  return <section className="card">
    <div className="card-head"><h2>{periodLabel(period)}</h2>{latest && <Snapshot site={site} />}</div>
    {data && <>
      <MetricsRow metrics={data.metrics} previous={data.previous} />
      <small>{data.coverage}</small>
      <p className="small">Prior period · {periodLabel(data.prior)} · {data.prior.imports.length ? data.prior.imports.map(i => VIEWS[i.kind]).join(", ") : "No matching export"}</p>
      {data.metrics.citations == null && <p className="note-banner">Add all days from the timeline to see a total for this period.</p>}
      {data.findings.length > 0 && <details>
        <summary>Matched declines to investigate</summary>
        {data.findings.map((f,i) => <p key={i}>{f.url ? <Link href={pagePath(site,f.url)}>{f.url.slice(site.length-1)}</Link> : f.query} · {f.evidence}</p>)}
      </details>}
    </>}
    <div className="lab-filters" role="group" aria-label="Imported tables">
      {period.imports.map(t => <button key={t.kind} className="ghost btn-small" aria-pressed={t.kind === kind} onClick={() => change(t.kind)}>{VIEWS[t.kind]} ({t.row_count})</button>)}
    </div>
    {current && <small>{VIEWS[current.kind]} · revision {current.revision} · imported {when(current.imported_at)}</small>}
    <input type="search" placeholder="Filter imported rows" aria-label="Filter imported rows" value={filter} onChange={e => { setFilter(e.target.value); setOffset(0); }} />
    {data ? <>
      {rows.length > 0 && kind === "daily" && <Daily rows={rows} />}
      <DataTable key={kind + offset} rows={rows} />
      <Pages step={50} offset={offset} next={data.next} change={setOffset} />
      {(kind === "pages" || kind === "pairs") && rows.length > 0 &&
        <details><summary>Explore linked pages</summary>
          {Array.from(new Set(rows.map(r => String(r.page)))).map(url => <p key={url}><Link href={pagePath(site,url)}>{url.slice(site.length - 1)}</Link></p>)}
        </details>}
    </> : <Progress error={error} retry={reload} />}
  </section>;
}

export function BingAI({ site }: { site: Context }) {
  const [offset, page] = useState(0);
  const [selected, select] = useState("");
  const [adding, setAdding] = useState(false);
  const [message, notify] = useState("");
  const { data, error, reload } = useData<History>("bing_ai_history", { site_url: site.site_url, limit: 50, offset });
  const property = site.properties.bing;
  if (!property) return <section className="card"><h2>Bing AI Performance</h2>
    <p><Link href={rootPath(site.site_url,"profile")}>Link a Bing property</Link> before importing its AI performance reports.</p>
  </section>;
  if (!data) return <Progress error={error} retry={reload} />;
  const active = data.periods.find(p => periodLabel(p) === selected) ?? data.periods[0];
  function done(item: Import, created: boolean) {
    notify((created ? "Saved " : "Already saved · ") + VIEWS[item.kind] + " · " + quantity(item.row_count,"row") + " · " + periodLabel(item));
    select(periodLabel(item));
    setAdding(false);
    reload();
  }
  return <>
    <section className="card">
      <div className="card-head"><h2>Bing AI Performance</h2>
        {active && <button onClick={() => { setAdding(!adding); notify(""); }}>{adding ? "Cancel import" : "Import table"}</button>}
      </div>
      <p>Compare citations in Microsoft’s AI experiences with the grounding queries and pages in your <a href="https://www.bing.com/webmasters/help/ai-performance-9f8e7d6c" target="_blank" rel="noreferrer">Bing exports</a>.</p>
      {active && <label>Export period<select value={periodLabel(active)} disabled={adding} onChange={e => select(e.target.value)}>
        {data.periods.map(p => <option key={periodLabel(p)} value={periodLabel(p)}>{periodLabel(p)} · {quantity(p.imports.length,"table")}</option>)}
      </select></label>}
      <Pages step={50} offset={offset} next={data.next} change={n => { page(n); select(""); setAdding(false); }} />
      {message && <p role="status" className="result-ok">{message}</p>}
    </section>
    {(!active || adding) && <ImportForm site={site.site_url} property={property} periods={data.periods} selected={active} done={done} />}
    {active && <Results key={periodLabel(active)} site={site.site_url} period={active} latest={!offset && active === data.periods[0]} />}
  </>;
}
