import { useState } from "react";
import { METRICS, METRIC_SOURCES, points, type MeasureSource } from "../../../src/experiments/model";
import { field, rootPath, workspace, type Context } from "../sites/client";
import { Link } from "../components/nav";
import { pretty } from "../sites/Numbers";
import { useAction } from "../sites/shared";

export const titles = { search: "Google Search", google_ai: "Google AI", analytics: "GA4", visibility: "AI answers" };

function Filters() {
  return <details>
    <summary>Limit which answers count</summary>
    <p className="muted small">Leave fields blank to compare all matching questions. Names and IDs must match the recorded values.</p>
    <div className="site-fields">
      {["prompt_id", "topic", "market", "engine", "model"].map(key =>
        <label key={key}>{key === "prompt_id" ? "Question ID" : pretty(key)}<input name={key} maxLength={150} /></label>)}
      <label>Channel<select name="channel"><option value="">All channels</option>
        <option value="api">API</option><option value="import">Import</option></select></label>
    </div>
  </details>;
}

function PagesToMeasure({ site_url, url, analytics }: { site_url: string; url: string; analytics: boolean }) {
  return <>
    <p className="small muted">Leave both URLs blank to measure the linked property on this hostname. Choose a similar, unchanged page to subtract its change from yours.</p>
    <div className="site-fields">
      <label>Test page<input type="url" name="url" placeholder={site_url + "pricing"} defaultValue={url} /></label>
      <label>Comparison page<input type="url" name="control_url" placeholder={site_url + "plans"} /></label>
      {analytics && <label>GA4 property time zone<input name="time_zone" required placeholder="America/Denver" /></label>}
    </div>
  </>;
}

export function PlanBuilder({ site, saved, first }: { site: Context; saved: () => void; first: boolean }) {
  const available = METRIC_SOURCES.filter(key => key === "analytics" ? site.properties.ga4 : key === "visibility" || site.properties.gsc);
  const [source, choose] = useState<MeasureSource>(available[0]!);
  const [metric, select] = useState<string>(METRICS[source][0]);
  const action = useAction();
  const url = new URLSearchParams(location.search).get("url") || "";
  const submit = action.submit(async data => {
    await workspace("plan_experiment", { site_url: site.site_url, ...Object.fromEntries(data),
      days: Number(field(data, "days")), minimum_change: Number(field(data, "minimum_change")) });
    saved();
  });
  function change(key: MeasureSource) {
    choose(key);
    select(METRICS[key][0]);
  }
  return <details className="card" open={first || undefined}>
    <summary><strong>Plan an experiment</strong></summary>
    <p>Choose what would count as an improvement. Link the change once it ships.</p>
    {available.length < 4 && <p className="muted small"><Link href={rootPath(site.site_url, "profile")}>Link Search Console or GA4</Link> to unlock more metrics.</p>}
    <form onSubmit={submit}>
      <label>Experiment name<input name="title" required maxLength={160} placeholder="Show example plans on pricing" /></label>
      <label>Hypothesis<textarea name="hypothesis" required maxLength={1000} rows={2} placeholder="If we explain pricing with real examples, more buyers will…" /></label>
      <div className="site-fields">
        <label>Measurement source<select name="source" value={source} onChange={e => change(e.target.value as MeasureSource)}>
          {available.map(key => <option key={key} value={key}>{titles[key]}</option>)}
        </select></label>
        <label>Success metric<select name="metric" value={metric} onChange={e => select(e.target.value)}>
          {METRICS[source].map(key => <option key={key} value={key}>{pretty(key)}</option>)}
        </select></label>
        <label>Direction<select name="direction"><option value="increase">Increase</option><option value="decrease">Decrease</option></select></label>
        <label>Minimum change · {points(metric) ? "percentage points" : "absolute units"}
          <input name="minimum_change" type="number" required min={0.0001} max={points(metric) ? 100 : undefined} step="any" /></label>
        <label>Days per period<input name="days" type="number" required min={1} max={90} defaultValue={28} /></label>
      </div>
      {source === "visibility" ? <Filters /> : <PagesToMeasure site_url={site.site_url} url={url} analytics={source === "analytics"} />}
      <button disabled={action.busy}>Save plan</button>{action.status}
    </form>
  </details>;
}
