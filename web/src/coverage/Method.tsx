import type { Scope } from "../../../src/coverage/model";
import { SOURCES, type Source } from "../../../src/signals/model";
import { when } from "../sites/shared";

export function Method({ scope }: { scope: Scope }) {
  return <>
    {scope.limited.map(x => <p className="note-banner small" key={x}>{x}</p>)}
    <details className="small muted">
      <summary>Data sources and limits</summary>
      <p>Answers from {when(scope.since)} until {when(scope.until)}. {scope.methodology}</p>
      {scope.sources.map(s => <p key={s.source}>{SOURCES[s.source as Source].name} · {s.period} · saved {when(s.captured_at)}</p>)}
      <p>The latest Search Console report contributes up to 100 sampled query and page pairs. Save the Bing AI report after each import. Landing page totals include all sources.</p>
    </details>
  </>;
}
