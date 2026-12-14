import { useState } from "react";
import { CHANGES, type Edit, type Simulation } from "../../../src/navigation/model";
import { CopyButton } from "../components/CopyButton";
import { Link } from "../components/nav";
import { field, pagePath, useData } from "../sites/client";
import { pretty } from "../sites/Numbers";
import { Pages, Progress, useAction } from "../sites/shared";

export const pathOf = (url: string) => URL.parse(url)?.pathname || url;
export type Plan = { changes: Edit[]; version: string };

const names = { add:"Add link", remove:"Remove link", retire:"Retire page" };
const outcomes = { lost:"Lost route", farther:"Longer route", retired:"Retired", reached:"New route", closer:"Shorter route", dependency:"Dependency changed" };

function Alternative({ site, entry, draft }: { site: string; entry: string; draft: Plan }) {
  const [offset, change] = useState(0);
  const args = { site_url:site, entry, ...draft };
  const { data, error, reload } = useData<Simulation>("simulate_links",{ ...args,offset,limit:8 });
  if (!data) return <Progress error={error} retry={reload} label="Comparing routes…" />;
  const { before, after } = data;
  const example = JSON.stringify({ method:"sites.simulate_links", arguments:{ ...args,changes:data.changes } },null,2);
  return <div>
    <div className="card-head link-impact-title">
      <h3>Simulated impact</h3>
      <CopyButton label="Copy simulation for agent" value={example} />
    </div>
    <p>Reachable pages <strong>{before.reachable} → {after.reachable}</strong> · Required pages <strong>{before.required} → {after.required}</strong></p>
    <div className="property-tags">{Object.entries(data.outcomes).filter(([,n])=>n>0).map(([key,n]) =>
      <span key={key}>{pretty(key)} {n}</span>)}</div>
    {!data.total && <p>No change to the recorded shortest distances or required pages.</p>}
    {data.affected.map(p => <div className="map-line" key={p.url}>
      <div><Link href={pagePath(site,p.url)}>{pathOf(p.url)}</Link>
        <small>Depth {p.before ?? "—"} → {p.after ?? "—"} · Dependent pages {p.dependents_before} → {p.dependents_after}</small>
        {p.required_before !== p.required_after && <small>Required via {p.required_before ? pathOf(p.required_before) : "—"} → {p.required_after ? pathOf(p.required_after) : "—"}</small>}
      </div>
      <strong className={p.outcome==="lost" ? "result-bad" : ""}>{outcomes[p.outcome]}</strong>
    </div>)}
    <Pages offset={offset} change={change} step={8} next={data.next} />
    <small>Based on recorded links only. Verify useful alternatives in the live navigation before making a change.</small>
  </div>;
}

function AddChange({ add }: { add: (item: Edit)=>void }) {
  const [action, choose] = useState<Edit["action"]>("add");
  const { submit, status } = useAction();
  return <form onSubmit={submit(async (form,node)=>{
    const from = field(form,"from");
    const to = field(form,"to");
    if (!from || (action!=="retire" && !to)) throw new Error("Enter the public paths to test.");
    add({ action,from,...(action!=="retire" && {to}) });
    for (const input of node.querySelectorAll("input")) input.value="";
  })}>
    <div className="link-edits">
      <label>Proposed change<select value={action} onChange={e=>choose(e.target.value as Edit["action"])}>
        {CHANGES.map(v=><option key={v} value={v}>{names[v]}</option>)}
      </select></label>
      <label>{action==="retire" ? "Page to retire" : "From path"}<input name="from" required placeholder="/guides/" maxLength={700} /></label>
      {action!=="retire" && <label>To path<input name="to" required placeholder="/plans" maxLength={700} /></label>}
      <button>Add to preview</button>
    </div>
    {status}
  </form>;
}

export function TestChanges({ site,entry,version,draft,set }: {
  site: string; entry: string; version: string; draft: Plan; set: (next: Plan)=>void;
}) {
  const replace = (changes: Edit[]) => set({ changes,version:draft.changes.length ? draft.version : version });
  return <section className="card" id="link-preview" tabIndex={-1}>
    <div className="card-head"><h2>Test a change</h2>
      {draft.changes.length>0 && <button className="ghost btn-small" onClick={()=>replace([])}>Clear preview</button>}
    </div>
    <p className="muted">Combine up to 25 changes. Retiring a page removes it and its links from the simulation. The inventory and live website stay unchanged.</p>
    {draft.changes.map((change,i)=><div className="map-line" key={i}>
      <div><strong>{names[change.action]}</strong> {pathOf(change.from)} {change.to && "→ "+pathOf(change.to)}</div>
      <button className="ghost btn-small" onClick={()=>replace(draft.changes.filter((_,j)=>i!==j))}>Undo</button>
    </div>)}
    {draft.changes.length<25 && <AddChange add={edit=>replace([...draft.changes,edit])} />}
    {draft.changes.length>0 && <Alternative key={JSON.stringify(draft)} draft={draft} site={site} entry={entry} />}
  </section>;
}
