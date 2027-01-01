import { useState } from "react";
import type { Prompt } from "../../../src/visibility/model";
import { Link } from "../components/nav";
import { CopyButton } from "../components/CopyButton";
import { field, lines, useData, workspace, type Context } from "../sites/client";
import { Pages, Progress, quantity, useAction, when } from "../sites/shared";
import { lab, type PromptPage } from "./shared";

type Idea = Pick<Prompt, "question" | "topic" | "market" | "intent">;
type Ideas = { suggestions: Idea[]; guidance: string };
type Saved = { added: number; duplicates: number };

function Draft({ site, saved }: { site: Context; saved: () => void }) {
  const site_url = site.site_url;
  const { data, error, reload } = useData<Ideas>("suggest_prompts", { site_url });
  const commerce = !site.profile.question_style || site.profile.question_style === "commerce";
  const empty = { question: "", topic: "", market: site.profile.market.slice(0, 120), intent: 3 };
  const [idea, setIdea] = useState<Idea>(empty);
  const { busy, status, submit } = useAction();
  return <section className="card">
    <h2>{commerce ? "Track buyer questions" : "Track audience questions"}</h2>
    <p className="muted">Use your audience’s wording. Group questions with the same market, language and intent.</p>
    <form onSubmit={submit(async form => {
      const language = field(form, "language");
      const prompts = lines(idea.question).map(question => ({ ...idea, question, language }));
      const result = await workspace<Saved>("add_prompts", { site_url, prompts });
      setIdea({ ...idea, question: "" });
      saved();
      return result.added + " added · " + result.duplicates + " already tracked";
    })}>
      {data ? <label>Ideas from your profile<select value="" onChange={e => {
        if (!e.target.value) return;
        const next = data.suggestions[Number(e.target.value)]!;
        if (!idea.question || confirm("Replace the current draft with this suggestion?")) setIdea(next);
      }}><option value="">Start with a suggestion or write your own</option>
        {data.suggestions.map((p, i) => <option value={i} key={i}>{p.question}</option>)}</select>
        <small>{data.guidance}</small></label> : <Progress error={error} retry={reload} />}
      <label>Questions, one per line<textarea name="questions" required rows={4} placeholder={commerce ? "Which tool works best for a small team?" : "What would a visitor ask?"}
        value={idea.question} onChange={e => setIdea({ ...idea, question: e.target.value })} /></label>
      <div className="site-fields">
        <label>Topic<input maxLength={150} value={idea.topic} onChange={e => setIdea({ ...idea, topic: e.target.value })} /></label>
        <label>{commerce ? "Purchase intent" : "Audience intent"}<select value={idea.intent} onChange={e => setIdea({ ...idea, intent: Number(e.target.value) })}>
          {["1 · Learning", "2 · Exploring", "3 · Evaluating", "4 · Comparing", commerce ? "5 · Ready to buy" : "5 · Ready to act"].map((v, i) =>
            <option key={v} value={i + 1}>{v}</option>)}</select></label>
        <label>Market<input maxLength={120} value={idea.market} onChange={e => setIdea({ ...idea, market: e.target.value })} /></label>
        <label>Language<input name="language" maxLength={50} placeholder="e.g. English" /></label>
      </div>
      <button disabled={busy}>Save questions</button> <span className="muted small">Up to 100 at once. No API calls.</span>
      {status}
    </form>
  </section>;
}

function QuestionItem({ prompt, refresh }: { prompt: Prompt; refresh: () => void }) {
  const { busy, run, status } = useAction();
  return <article className="lab-item">
    <div className="card-head"><strong>{prompt.question}</strong>
      {!prompt.active && <span className="pill pill-off">Paused</span>}</div>
    <small>{[prompt.topic, prompt.market, prompt.language, "Intent " + prompt.intent + "/5", quantity(prompt.answers, "answer"),
      prompt.last_run && "Last observed " + when(prompt.last_run)].filter(Boolean).join(" · ")}</small>
    <div className="row">
      {prompt.active === 1 && <Link href={lab(prompt.site_url, "answers") + "?import=" + prompt.id}>Add answer</Link>}
      {!!prompt.answers && <Link href={lab(prompt.site_url, "answers") + "?prompt=" + prompt.id}>View answers</Link>}
      <CopyButton label="Copy question" value={prompt.question} />
      <Link href={lab(prompt.site_url,"coverage/" + prompt.id)}>Answer map</Link>
      <CopyButton label="Copy ID" value={prompt.id} />
      <button disabled={busy} className="ghost btn-small" onClick={() => run(async () => {
        await workspace("set_prompt_active", { site_url: prompt.site_url, prompt_id: prompt.id, active: !prompt.active });
        refresh();
      })}>{prompt.active ? "Pause" : "Resume"}</button>
    </div>
    {status}
  </article>;
}

export function Questions({ site }: { site: Context }) {
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const { data, error, reload } = useData<PromptPage>("list_prompts", {
    site_url: site.site_url, search, include_paused: true, limit: 10, offset,
  });
  return <>
    <Draft site={site} saved={() => { setOffset(0); setSearch(""); reload(); }} />
    <section className="card">
      <div className="card-head"><h2>Question library</h2>
        <input type="search" className="compact-select" placeholder="Search questions" aria-label="Search questions"
          value={search} onChange={e => { setSearch(e.target.value); setOffset(0); }} /></div>
      {data ? <>
        {data.prompts.map(p => <QuestionItem key={p.id} prompt={p} refresh={reload} />)}
        {!data.prompts.length && <p className="muted">No questions found. Save a question above to begin.</p>}
        <Pages offset={offset} change={setOffset} next={data.next} step={10} />
      </> : <Progress error={error} retry={reload} />}
    </section>
  </>;
}
