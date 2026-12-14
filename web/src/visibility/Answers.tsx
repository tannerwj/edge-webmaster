import { useState } from "react";
import type { Answer } from "../../../src/visibility/model";
import { Link, navigate } from "../components/nav";
import { field, lines, useData, workspace, type Context } from "../sites/client";
import { Pages, Progress, quantity, useAction, when } from "../sites/shared";
import { evidence, lab, PromptPicker } from "./shared";

type Row = Pick<Answer, "id" | "prompt_id" | "question" | "engine" | "model" | "channel" | "observed_at" | "mentions" | "needs_recheck"> &
  { citations: number; recommendations: string[] | null; fact_issues: number | null };
type Results = { answers: Row[]; next: number | null };
type Receipt = { created: number; duplicates: number; ids: string[] };

function observation(form: FormData, external: string) {
  const date = field(form, "time");
  return {
    prompt_id: field(form, "prompt_id"), engine: field(form, "engine"), model: field(form, "model"),
    answer: field(form, "answer"), citations: lines(field(form, "citations")),
    followups: lines(field(form, "followups")), searches: lines(field(form, "searches")),
    external_id: external, observed_at: date ? Math.floor(new Date(date).getTime() / 1000) : undefined,
  };
}

function AddAnswer({ site_url, preset, reload }: { site_url: string; preset?: string; reload: () => void }) {
  const query = new URLSearchParams(location.search);
  const [bulk, setBulk] = useState(false);
  const [external, setExternal] = useState(() => crypto.randomUUID());
  const { submit, busy, status } = useAction();
  return <details className="card" open={!!preset}>
    <summary>Add an answer</summary>
    <div className="row">
      <button className={bulk ? "ghost" : ""} aria-pressed={!bulk} onClick={() => setBulk(false)}>Paste answer</button>
      <button className={bulk ? "" : "ghost"} aria-pressed={bulk} onClick={() => setBulk(true)}>Import JSON</button>
    </div>
    <form onSubmit={submit(async (form, el) => {
      const answers = bulk ? JSON.parse(field(form, "json")) : [observation(form, external)];
      const result = await workspace<Receipt>("record_answers", { site_url, answers });
      if (!bulk && result.ids[0]) {
        navigate(evidence(site_url, result.ids[0]));
        window.scrollTo({ top: 0 });
        return;
      }
      el.reset(); setExternal(crypto.randomUUID()); reload();
      return result.created + " imported · " + result.duplicates + " duplicates";
    })}>
      {bulk ? <>
        <p>Paste an array of up to 25 observations. Use prompt IDs from Questions, stable external IDs for retries and Unix seconds for dates.</p>
        <label>Answer records<textarea name="json" required rows={8} placeholder={'[{"prompt_id":"…","engine":"ChatGPT","answer":"…","external_id":"batch-1-answer-1"}]'} /></label>
      </> : <>
        <PromptPicker site_url={site_url} preset={preset} />
        <div className="site-fields">
          <label>Answer engine<input required name="engine" defaultValue={query.get("engine") ?? ""} maxLength={80} placeholder="e.g. ChatGPT" /></label>
          <label>Model or version<input name="model" defaultValue={query.get("model") ?? ""} maxLength={100} /></label>
        </div>
        <label>Full answer<textarea required name="answer" maxLength={20000} rows={7} /></label>
        <label>Additional citation URLs, one per line<textarea name="citations" placeholder="Links in the answer are included automatically." /></label>
        <details>
          <summary>Observation time, searches and follow-ups</summary>
          <label>Observed at (local time, defaults to now)<input name="time" type="datetime-local" /></label>
          <label>Searches made by the engine, one per line<textarea name="searches" /></label>
          <label>Suggested follow-up questions, one per line<textarea name="followups" /></label>
        </details>
      </>}
      <p className="small muted">Remove private data first. The full answer and sources will be accessible to readers of this site.</p>
      <button disabled={busy}>{bulk ? "Import observations" : "Save and review"}</button>
      {status}
    </form>
  </details>;
}

function AnswerRow({ item: a, site_url }: { item: Row; site_url: string }) {
  return <article className="lab-item">
    <div className="card-head"><div className="row">
      <strong>{a.engine}{a.model ? " · " + a.model : ""}</strong>
      <span className="pill pill-off">{a.channel === "api" ? "API" : "Import"}</span>
      <span className={"pill " + (a.recommendations ? "pill-ok" : "pill-warn")}>{a.needs_recheck ? "Recheck brands" : a.recommendations ? "Reviewed" : "Needs review"}</span>
    </div><small>{when(a.observed_at)}</small></div>
    <p><Link href={evidence(site_url, a.id)}>{a.question}</Link></p>
    <small>{quantity(a.citations, "citation")} · {a.needs_recheck ? "Previous brand matches" : "Mentioned"} {a.mentions.join(", ") || "no tracked brands"}</small>
    {a.recommendations && <small>Recommended {a.recommendations.join(" → ") || "none"} · {quantity(a.fact_issues ?? 0, "flagged claim")}</small>}
  </article>;
}

export function Answers({ site }: { site: Context }) {
  const site_url = site.site_url;
  const query = new URLSearchParams(location.search);
  const [prompt, setPrompt] = useState(query.get("prompt") ?? "");
  const [pending, setPending] = useState(query.has("unreviewed"));
  const [offset, setOffset] = useState(0);
  const { data, error, reload } = useData<Results>("list_answers", { site_url, offset, prompt_id: prompt, unreviewed: pending });
  return <>
    <AddAnswer site_url={site_url} preset={query.get("import") ?? undefined} reload={reload} />
    <section className="card">
      <div className="card-head"><h2>Answer history</h2>
        <label className="inline-check"><input type="checkbox" checked={pending}
          onChange={e => { setPending(e.target.checked); setOffset(0); }} />Needs review only</label></div>
      {prompt && <button className="ghost btn-small" onClick={() => { setPrompt(""); setOffset(0); }}>Clear question filter ×</button>}
      {!data ? <Progress error={error} retry={reload} /> : <>
        {data.answers.map(a => <AnswerRow key={a.id} item={a} site_url={site_url} />)}
        {!data.answers.length && <p className="muted">{pending ? "No answers are waiting for review." :
          <>No answers here yet. Add one above or <Link href={lab(site_url, "runs")}>connect an API</Link>.</>}</p>}
        <Pages offset={offset} next={data.next} change={setOffset} step={15} />
      </>}
    </section>
  </>;
}
