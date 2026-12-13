import { useState } from "react";
import { useData } from "../sites/client";

const fields = { engine: "Engines", model: "Models", channel: "Methods", market: "Markets", language: "Languages", topic: "Topics" };
type Field = keyof typeof fields;
type Options = Record<Field, string[]>;
export type Filters = Partial<Record<Field, string>> & { site_url: string; since?: number };
const labels: Record<string, string> = { api: "API", import: "Import" };

export function useFilters(site_url: string) {
  const [values, change] = useState<Filters>({ site_url });
  const [days, period] = useState(0);
  const { data } = useData<Options>("visibility_filters", { site_url });
  const select = (name: Field, list: string[]) => <select className="compact-select" key={name} aria-label={fields[name]}
    value={values[name] ?? ""} onChange={e => change({ ...values, [name]: e.target.value })}>
    <option value="">All {fields[name].toLowerCase()}</option>
    {list.map(v => <option value={v} key={v}>{name === "channel" ? labels[v] ?? v : v}</option>)}
  </select>;
  const controls = <div className="lab-filters">
    <select className="compact-select" value={days} aria-label="Observation window" onChange={e => {
      const n = Number(e.target.value);
      period(n);
      change({ ...values, since: n ? Math.floor(Date.now() / 1000) - n * 86400 : undefined });
    }}>
      <option value="0">All dates</option>
      {[7, 14, 28, 90].map(n => <option key={n} value={n}>Last {n} days</option>)}
    </select>
    {data && (Object.keys(fields) as Field[]).map(k => (data[k]?.length > 1 || values[k]) && select(k, data[k]))}
    {(days || Object.values(values).filter(Boolean).length > 1) ? <button className="ghost btn-small" onClick={() => {
      change({ site_url }); period(0);
    }}>Reset</button> : null}
  </div>;
  return { controls, values, days };
}
