import { useState } from "react";
import type { Prompt } from "../../../src/visibility/model";
import { Link } from "../components/nav";
import { rootPath, useData } from "../sites/client";
import { Progress } from "../sites/shared";

export const lab = (url: string, section = "") => rootPath(url, "visibility") + (section ? "/" + section : "");
export const evidence = (url: string, id: string) => lab(url, "answers/" + id);
export type PromptPage = { prompts: Prompt[]; next: number | null };

export function PromptPicker({ site_url, preset, onChange }: { site_url: string; preset?: string; onChange?: (p?: Prompt) => void }) {
  const [search, setSearch] = useState(preset ?? "");
  const [id, setId] = useState(preset ?? "");
  const { data, error, reload } = useData<PromptPage>("list_prompts", { site_url, search, limit: 100 });
  const selected = data?.prompts.find(p => p.id === id);
  return <>
    {(search || data?.next != null || !data) && <label>Find a question
      <input type="search" placeholder="Question text or ID" value={search} onChange={e => {
        setSearch(e.target.value); setId(""); onChange?.();
      }} /></label>}
    {!data ? <Progress error={error} retry={reload} /> : <>
      <label>Saved question<select name="prompt_id" required value={selected?.id ?? ""} onChange={e => {
        setId(e.target.value); onChange?.(data.prompts.find(p => p.id === e.target.value));
      }}>
        <option value="">Select a question</option>
        {data.prompts.map(p => <option value={p.id} key={p.id}>{[p.question, p.market, p.language].filter(Boolean).join(" · ")}</option>)}
      </select></label>
      {selected && <p className="question-preview">{selected.question}<small>{[selected.market, selected.language].filter(Boolean).join(" · ")}</small></p>}
      {!data.prompts.length && <small>No matching active questions. <Link href={lab(site_url, "questions")}>Add a question</Link></small>}
      {data.next != null && <small>Showing 100 questions. Search to narrow the list.</small>}
    </>}
  </>;
}
