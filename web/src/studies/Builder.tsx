import { useState } from "react";
import type { Study, Target } from "../../../src/studies/model";
import { ENGINES } from "../../../src/visibility/model";
import { Link, navigate } from "../components/nav";
import { field, useData, workspace } from "../sites/client";
import { Pages, Progress, useAction } from "../sites/shared";
import { lab, type PromptPage } from "../visibility/shared";

function Questions({ url, ids, set }: { url: string; ids: string[]; set: (ids: string[]) => void }) {
  const [offset, move] = useState(0);
  const [search, filter] = useState("");
  const { data, error, reload } = useData<PromptPage>("list_prompts", { site_url: url, offset, search, limit: 25 });
  function add(values: string[]) {
    set([...new Set([...ids, ...values])].slice(0, 100));
  }
  return <>
    <div className="card-head">
      <h3>Choose questions · {ids.length}/100</h3>
      <div className="row">
        <button type="button" className="ghost btn-small" disabled={!data?.prompts.length || ids.length === 100}
          onClick={() => add(data!.prompts.map(p => p.id))}>Select this page</button>
        <button type="button" className="ghost btn-small" disabled={!ids.length} onClick={() => set([])}>Clear selection</button>
      </div>
    </div>
    {(search || data?.next || offset) ? <input type="search" aria-label="Search study questions" placeholder="Search question text"
      value={search} onChange={e => { move(0); filter(e.target.value); }} /> : null}
    {!data ? <Progress error={error} retry={reload} /> : <>
      <div className="study-questions">{data.prompts.map(p => <label key={p.id} className="inline-check">
        <input type="checkbox" checked={ids.includes(p.id)} disabled={ids.length >= 100 && !ids.includes(p.id)}
          onChange={e => e.target.checked ? add([p.id]) : set(ids.filter(id => id !== p.id))} />
        <span>{p.question}<small>{[p.market, p.language, p.topic, "Intent " + p.intent + "/5"].filter(Boolean).join(" · ")}</small></span>
      </label>)}</div>
      {!data.prompts.length && <p>No matching questions. <Link href={lab(url, "questions")}>Add questions →</Link></p>}
      <Pages offset={offset} step={25} next={data.next} change={move} />
    </>}
  </>;
}

function TargetRow({ item, set, remove, number }: {
  item: Target; set: (v: Target) => void; remove?: () => void; number: number;
}) {
  const api = item.channel === "api";
  return <div className="target-row">
    <label>Method {number}<select value={item.channel} onChange={e => {
      const active = e.target.value === "api";
      set({ channel: active ? "api" : "import", engine: active ? ENGINES[0] : "", model: "" });
    }}><option value="import">Imported answer</option><option value="api">Approved API</option></select></label>
    <label>Engine {number}{api ? <select value={item.engine} onChange={e => set({ ...item, engine: e.target.value })}>
      {ENGINES.map(name => <option key={name}>{name}</option>)}</select> :
      <input required list="study-engines" maxLength={80} value={item.engine} onChange={e => set({ ...item, engine: e.target.value })} />}</label>
    <label>Model {number}<input list="study-models" required={api} maxLength={100} value={item.model}
      placeholder={api ? "Exact model ID" : "Blank for unspecified"} onChange={e => set({ ...item, model: e.target.value })} /></label>
    {remove && <button className="ghost btn-small" type="button" onClick={remove}>Remove</button>}
  </div>;
}

const blank: Target = { engine: "", model: "", channel: "import" };
export function Builder({ site_url }: { site_url: string }) {
  const [ids, set] = useState<string[]>([]);
  const [targets, update] = useState<Target[]>([blank]);
  const [runs, amount] = useState(10);
  const [key] = useState(() => crypto.randomUUID());
  const { data } = useData<{ engine: string[]; model: string[] }>("visibility_filters", { site_url });
  const action = useAction();
  const submit = action.submit(async data => {
    const { study } = await workspace<{ study: Study }>("create_study", { site_url, title: field(data, "title"),
      target_runs: runs, minimum_days: Number(field(data, "days")), prompt_ids: ids, targets, external_id: key });
    navigate(lab(site_url, "studies/" + study.id));
    window.scrollTo({ top: 0 });
  });
  return <form className="card" onSubmit={submit}>
    <h2>Create a study</h2>
    <p>Save a fixed set of buyer questions and targets. Repeat it over time to compare recommendations and rank.</p>
    <label>Study name<input name="title" required maxLength={140} placeholder="Studio buying decisions · US" /></label>
    <Questions url={site_url} ids={ids} set={set} />
    <h3>Where to sample</h3>
    <small>Match the recorded engine and model exactly. A blank model includes only answers with an unspecified version. Imported answers stay separate from API runs.</small>
    <datalist id="study-engines">{data?.engine.map(value => <option value={value} key={value} />)}</datalist>
    <datalist id="study-models">{data?.model.map(value => <option value={value} key={value} />)}</datalist>
    {targets.map((item, i) => <TargetRow key={i} item={item} number={i + 1}
      set={v => update(targets.map((t, j) => j === i ? v : t))}
      remove={targets.length > 1 ? () => update(targets.filter((_, j) => j !== i)) : undefined} />)}
    {targets.length < 6 && <button className="ghost btn-small" type="button" onClick={() => update([...targets, blank])}>Add target</button>}
    <div className="site-fields">
      <label>Samples per question and target<input type="number" min="1" max="30" required value={runs || ""} onChange={e => amount(Number(e.target.value))} /></label>
      <label>Minimum distinct UTC days<input type="number" name="days" min="1" max={runs} required defaultValue="3" /></label>
    </div>
    <p><strong>{ids.length * targets.length * runs} planned answers</strong> · Saving a study never runs an engine or approves spending.</p>
    <button disabled={!ids.length || action.busy}>Save study</button>{action.status}
  </form>;
}
