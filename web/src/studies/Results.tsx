import { useState } from "react";
import type { Comparison, Rates } from "../../../src/studies/model";
import { CopyButton } from "../components/CopyButton";
import { useData } from "../sites/client";
import { count, rate } from "../sites/Numbers";
import { Progress, quantity } from "../sites/shared";

const columns = { mention_rate: "Mentioned", recommendation_rate: "Recommended", first_rate: "First choice",
  mean_rank: "Mean rank", share: "Share of choices", positive_rate: "Positive" };
const fields = Object.keys(columns) as (keyof typeof columns)[];

function Metric({ value, prior, metric }: { value: Rates; prior?: Rates; metric: keyof typeof columns }) {
  const n = value[metric];
  const prev = prior?.[metric];
  const rank = metric === "mean_rank";
  const groups = rank ? value.rank_groups : metric === "positive_rate" ? value.sentiment_groups : metric === "share" ? value.share_groups : null;
  function format(x: number) { return rank ? count(x) : rate(x); }
  const change = prev == null || n == null ? null : (n - prev) * (rank ? 1 : 100);
  return <td>
    <strong>{n == null ? "—" : format(n)}</strong>
    {change !== null && <small>{change > 0 ? "+" : ""}{count(change)}{rank ? " places" : " pp"}</small>}
    {groups != null && <small>{quantity(groups, "group")}</small>}
  </td>;
}

function Board({ data }: { data: Comparison }) {
  const [paired, toggle] = useState(data.paired.current.groups > 0);
  const board = paired ? data.paired.current : data.current;
  const previous = paired ? data.paired.previous : null;
  const { current, previous: before } = data.dates;
  return <section className="card">
    <div className="card-head"><h2>Study results</h2><CopyButton label="Copy results" value={JSON.stringify(data, null, 2)} /></div>
    <label className="inline-check"><input type="checkbox" checked={paired} onChange={e => toggle(e.target.checked)} />
      Compare matching groups ({data.paired.current.groups}/{data.expected})</label>
    <p className="small">{current.start_date} – {current.end_date}{paired && <> compared with {before.start_date} – {before.end_date}</>} · UTC</p>
    <p>{quantity(board.groups, "complete group")} · {quantity(board.answers, "answer")}{previous && " vs " + previous.answers + " previously"}</p>
    {board.groups ? <>
      <p>Site citation rate <strong>{rate(board.citation_rate)}</strong>{previous && <> · Previously {rate(previous.citation_rate)}</>}</p>
      <div className="data-table"><table>
        <thead><tr><th>Brand</th>{fields.map(metric => <th key={metric}>{columns[metric]}</th>)}</tr></thead>
        <tbody>{board.brands.map(({ name, metrics }, i) => <tr key={name}>
          <td>{name}</td>{fields.map(key => <Metric key={key} metric={key} value={metrics} prior={previous?.brands[i]?.metrics} />)}
        </tr>)}</tbody>
      </table></div>
      <small>Lower rank is better. A dash means no eligible evidence. Rate differences are in percentage points (pp).</small>
    </> : <p className="muted">{paired ? "No matching complete groups yet. Turn off comparison to inspect this period alone." :
      "Complete the sample and review every answer in a group to include it here."}</p>}
    <ul className="small muted">{data.notes.map(note => <li key={note}>{note}</li>)}</ul>
  </section>;
}

export function Results({ query }: { query: object }) {
  const { data, error, reload } = useData<Comparison>("study_results", query);
  return data ? <Board data={data} /> : <Progress error={error} retry={reload} />;
}
