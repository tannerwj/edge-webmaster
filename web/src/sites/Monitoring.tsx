import { useState } from "react";
import { MONITOR_DAYS, SOURCES, type Brief, type RefreshResult, type Source } from "../../../src/signals/model";
import { conditionsFor, isRate, TARGETS, type Condition, type Watch } from "../../../src/signals/monitoring";
import { CopyButton } from "../components/CopyButton";
import { field, workspace } from "./client";
import { count, pretty, rate } from "./Numbers";
import { useAction, when } from "./shared";

const names: Record<Condition, string> = {
  below: "Below", above: "Above", drop_percent: "Drops by at least", rise_percent: "Rises by at least",
};

function ruleText(watch: Watch) {
  if (!watch.rule) return "Collection only";
  const { condition, metric, threshold } = watch.rule;
  const target = condition.endsWith("_percent") ? count(threshold) + "%" : isRate(metric) ? rate(threshold) : count(threshold);
  return [pretty(metric), names[condition].toLowerCase(), target].join(" ");
}

function RuleFields({ source, watch }: { source: Source; watch?: Watch }) {
  const rule = watch?.rule;
  const [metric, choose] = useState(rule?.metric ?? "");
  const [condition, compare] = useState<Condition>(rule?.condition ?? "below");
  const percent = condition.endsWith("_percent");
  const factor = isRate(metric) && !percent ? 100 : 1;
  const initial = rule?.metric === metric && rule.condition === condition ? Number((rule.threshold * factor).toFixed(6)) : "";
  return <>
    <label>Alert metric<select name="metric" value={metric} onChange={e => { choose(e.target.value); compare("below"); }}>
      <option value="">No alert</option>
      {TARGETS[source].map(key => <option key={key} value={key}>{pretty(key)}</option>)}
    </select></label>
    {metric && <><label>Condition<select name="condition" value={condition} onChange={e => compare(e.target.value as Condition)}>
      {conditionsFor(source, metric).map(c => <option key={c} value={c}>{names[c]}</option>)}</select></label>
      <label>Threshold{percent || isRate(metric) ? " (%)" : ""}<input name="threshold" type="number" required step="any" min={percent ? .000001 : 0}
        max={condition === "drop_percent" || factor === 100 ? 100 : undefined} key={metric + condition} defaultValue={initial} /></label>
      {percent && <small>Compared with the previous reporting period. A missing or zero baseline leaves this alert unevaluated.</small>}
    </>}
  </>;
}

function MonitorEditor({ data, source, change, reload }: {
  data: Brief; source: Source; change: (s: Source) => void; reload: () => void;
}) {
  const { submit, run, status, busy } = useAction();
  const current = data.watches.find(w => w.source === source);
  const site_url = data.site_url;
  return <form onSubmit={submit(async form => {
    const metric = field(form, "metric");
    const condition = field(form, "condition");
    const rate = isRate(metric) && !condition.endsWith("_percent");
    const threshold = Number(field(form, "threshold")) / (rate ? 100 : 1);
    await workspace("set_monitor", { site_url, source, id: current?.id, every_days: Number(field(form, "days")),
      rule: metric ? { metric, condition, threshold } : undefined });
    reload();
  })}>
    <div className="site-fields">
      <label>Report to monitor<select value={source} onChange={e => change(e.target.value as Source)}>
        {data.available.map(k => <option key={k} value={k}>{SOURCES[k].name}</option>)}</select></label>
      <label>Collect every (days)<input name="days" key={source} min={1} max={90} required type="number" defaultValue={current?.every_days ?? MONITOR_DAYS[source] ?? 1} /></label>
      <RuleFields source={source} watch={current} key={source + "-rule"} />
    </div>
    <button disabled={busy}>{current ? "Update monitor" : "Add monitor"}</button>
    {current && <button type="button" className="ghost" disabled={busy} onClick={() => run(async () => {
      if (!confirm("Remove this collection plan and alert? Saved reports will remain.")) return;
      await workspace("remove_monitor", { site_url, source, id: current.id });
      reload();
    })}>Remove monitor</button>}
    {status}
  </form>;
}

const labels = { off: "No alert", clear: "Within target", triggered: "Alert", unknown: "Awaiting data" };

export function Monitoring({ data, changed, reload, suggested }: {
  suggested: ReturnType<typeof useAction>;
  data: Brief; changed: (results: RefreshResult[]) => void; reload: () => void;
}) {
  const { busy, run, status } = useAction();
  const [source, change] = useState<Source>(data.available.includes("search") ? "search" : data.available[0]!);
  const [edit, setEdit] = useState(false);
  const due = data.watches.filter(w => w.due);
  const site_url = data.site_url;
  const missing = data.available.filter(s => MONITOR_DAYS[s] && !data.watches.some(w => w.source === s));
  const group = (days: number) => missing.filter(s => MONITOR_DAYS[s] === days).map(s => SOURCES[s].name).join(", ");
  const task = `Read sites.get_brief({site_url:"${site_url}"}). Check the collection plan. Use sites.refresh_due({site_url:"${site_url}"}) for due reports only. Repeat if reached_limit is true. Summarize failures and triggered thresholds. Never call paid answer APIs or change a website.`;
  return <section className="card">
    <div className="card-head"><h2>Report monitoring</h2>
      <button className="ghost btn-small" onClick={() => setEdit(!edit)}>{edit ? "Close editor" : "Manage monitors"}</button>
    </div>
    <p className="small muted">Set how often reports are due and which changes should appear in Opportunities. Collection starts when you or an agent requests it. Time periods use UTC days.</p>
    {!!missing.length && <div className="suggestion">
      <div><strong>Recommended monitors</strong>
        {group(1) && <small>Daily · {group(1)}</small>}
        {group(7) && <small>Weekly · {group(7)}</small>}
      </div>
      <button type="button" className="ghost btn-small" disabled={busy || suggested.busy} onClick={() => suggested.run(async () => {
        await workspace("setup_monitors", { site_url });
        reload();
        return "Collection plan saved. Existing monitors and alerts are unchanged.";
      })}>Add recommended ({missing.length})</button>
    </div>}
    {suggested.status}
    {data.watches.map(w => <div className="suggestion" key={w.id}>
      <div><strong>{SOURCES[w.source].name}</strong> · {w.every_days === 1 ? "Daily" : "Every " + w.every_days + " days"}
        <small>{ruleText(w)} · {w.due ? "Due now" : "Next check " + when(w.due_at)}</small>
        {w.last_failure && <small role="status">Last attempt failed · {w.last_failure}</small>}
      </div>
      <div className="row">
        <span className={"pill " + (w.state === "triggered" ? "pill-warn" : "pill-off")}>{labels[w.state]}</span>
        <button className="text-action" onClick={() => { change(w.source); setEdit(true); }}>Edit {SOURCES[w.source].name}</button>
      </div>
    </div>)}
    {!!data.watches.length && <div className="row">
      <button disabled={busy || !due.length} onClick={() => run(async () => {
        const result = await workspace<{ results: RefreshResult[] }>("refresh_due", { site_url, limit: data.available.length });
        changed(result.results);
      })}>Collect due reports ({due.length})</button>
      <CopyButton value={task} label="Copy collection task" />
    </div>}
    {status}
    {edit && <MonitorEditor data={data} source={source} change={change} reload={reload} />}
  </section>;
}
