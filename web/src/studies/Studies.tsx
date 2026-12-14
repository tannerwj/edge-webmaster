import { useState } from "react";
import type { Study } from "../../../src/studies/model";
import { Link } from "../components/nav";
import { useData } from "../sites/client";
import { Pages, Progress, quantity, when } from "../sites/shared";
import { lab } from "../visibility/shared";
import { Builder } from "./Builder";
import { Planner } from "./Planner";
import "./studies.css";

export function Studies({ site_url, id }: { site_url: string; id?: string }) {
  if (id) return <Planner key={id} id={id} site_url={site_url} />;
  return <Catalog site_url={site_url} />;
}

function Catalog({ site_url }: { site_url: string }) {
  const [offset, move] = useState(0);
  const [create, open] = useState(false);
  const { data, error, reload } = useData<{ studies: Study[]; next: number | null }>("list_studies", { site_url, offset });
  if (!data) return <Progress error={error} retry={reload} />;
  return <>
    {data.studies.length > 0 && <section className="card">
      <div className="card-head"><h2>Studies</h2>
        <button className="ghost btn-small" onClick={() => open(!create)}>{create ? "Cancel" : "New study"}</button></div>
      {data.studies.map(item => <div key={item.id} className="suggestion">
        <div><Link href={lab(site_url, "studies/" + item.id)}>{item.title} →</Link>
          <small>{quantity(item.prompt_ids.length, "question")} · {quantity(item.targets.length, "target")} · Saved {when(item.created_at)}</small></div>
        <span>{quantity(item.target_runs, "sample")} over {quantity(item.minimum_days, "day")}</span>
      </div>)}
      <Pages offset={offset} step={10} next={data.next} change={move} />
    </section>}
    {(create || !data.studies.length) && <Builder site_url={site_url} />}
  </>;
}
