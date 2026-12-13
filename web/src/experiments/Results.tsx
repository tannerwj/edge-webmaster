import { useState } from "react";
import { points, type Experiment, type Outcome, type Plan, type Sample } from "../../../src/experiments/model";
import { CopyButton } from "../components/CopyButton";
import { useData } from "../sites/client";
import { count, pretty } from "../sites/Numbers";
import { Progress, quantity, when } from "../sites/shared";

export function magnitude(metric: string, value: number | null) {
  if (value === null) return "—";
  const n = value.toLocaleString(undefined, { maximumFractionDigits: 4, signDisplay: "exceptZero" });
  return n + (points(metric) ? " pp" : "");
}

function Total({ label, sample, plan }: { label: string; sample: Sample; plan: Plan }) {
  const unit = plan.source === "visibility" ? "eligible answers" : plan.source === "analytics" ? "sessions" : "impressions";
  const pct = points(plan.metric);
  const n = sample.value === null ? "—" : (sample.value * (pct ? 100 : 1)).toLocaleString(undefined, { maximumFractionDigits: 4 }) + (pct ? "%" : "");
  return <div><dt>{label}</dt><dd>{n}</dd>
    <small>{count(sample.observations)} {unit} · {quantity(sample.days, "day")}</small></div>;
}

function History({ item }: { item: Experiment }) {
  const { data, error, reload } = useData<{ history: Outcome[] }>("get_experiment", { site_url: item.site_url, id: item.id });
  if (!data) return <Progress error={error} retry={reload} />;
  return <ol>{data.history.map((row, i) => <li key={i}>{when(row.measured_at)} · {magnitude(item.plan.metric, row.net_change)} · {pretty(row.verdict)}</li>)}</ol>;
}

export function Results({ item, result }: { item: Experiment; result: Outcome }) {
  const { plan } = item;
  const [history, show] = useState(false);
  return <>
    <dl className="metrics-row">
      <Total label="Before" sample={result.primary.before} plan={plan} />
      <Total label="After" sample={result.primary.after} plan={plan} />
      <div><dt>{result.control ? "Adjusted change" : "Change"}</dt>
        <dd>{magnitude(plan.metric, result.net_change)}</dd><small>{pretty(result.verdict)}</small></div>
    </dl>
    {result.control && <details><summary>Page change {magnitude(plan.metric, result.change)} · Comparison change {magnitude(plan.metric, result.control_change)}</summary>
      <dl className="metrics-row"><Total label="Comparison before" sample={result.control.before} plan={plan} />
        <Total label="Comparison after" sample={result.control.after} plan={plan} /></dl></details>}
    {result.matched != null && <p>{quantity(result.matched, "matched group")} · {result.excluded} excluded. Each matching question, engine, model and channel counts equally.</p>}
    {!!result.warnings.length && <ul>{result.warnings.map(message => <li key={message}>{message}</li>)}</ul>}
    <p className="small muted">Measured {when(result.measured_at)} · {quantity(result.other_changes, "other change")} in this window. This comparison alone cannot establish cause.</p>
    <div className="row"><CopyButton label="Copy measurement" value={JSON.stringify(item, null, 2)} />
      <button className="ghost btn-small" aria-expanded={history} onClick={() => show(!history)}>{history ? "Hide" : "Show"} measurement history</button></div>
    {history && <History item={item} />}
  </>;
}
