import type { PageScope } from "../../../src/pages/model";
import { SOURCES } from "../../../src/signals/model";
import { when } from "../sites/shared";

export function Coverage({ data }: { data: PageScope }) {
  return <details className="page-coverage">
    <summary>Sources and coverage{data.limited.length > 0 && " · Partial sample"}</summary>
    <p>{data.coverage}</p>
    {!!data.limited.length && <p>{data.limited.join(" · ")}</p>}
    {data.reports.map(r => <small key={r.source}>{SOURCES[r.source].name} · {r.period} · Collected {when(r.captured_at)}</small>)}
  </details>;
}
