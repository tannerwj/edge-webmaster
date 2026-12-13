import type { Integration, Readiness as Setup } from "../../../src/sites/discovery-model";
import { SOURCES, type Source } from "../../../src/signals/model";
import { Link } from "../components/nav";
import { CopyButton } from "../components/CopyButton";
import { labels, rootPath, useData } from "./client";
import { Progress, when } from "./shared";

function IntegrationRow({ item, site }: { item: Integration; site: string }) {
  const actions = { connect: "Connect", link: "Check links", collect: "Collect", observed: "Reports" };
  const href = item.state === "connect" ? "/connections/" + item.connection : rootPath(site, item.state === "link" ? "profile" : "reports");
  const title = item.provider === "pagespeed" ? "PageSpeed" : labels[item.provider];
  return <div className="suggestion">
    <div>
      <strong>{title}</strong>{item.property && <small>{item.property}</small>}
      <small>{item.note}</small>
      {item.last_collection && <small>{item.collected.map(s => SOURCES[s as Source].name).join(", ")} · {when(item.last_collection)}</small>}
    </div>
    <Link href={href}>{actions[item.state]} →</Link>
  </div>;
}

export function Readiness({ site_url }: { site_url: string }) {
  const { data, error, reload } = useData<Setup>("readiness", { site_url });
  if (!data) return <Progress error={error} retry={reload} label="Checking setup…" />;
  const task = `Read sites.readiness(${JSON.stringify({ site_url })}) and sites.get_context for this hostname. Check the available mappings, evidence and missing customer context. Identify the most valuable next step, list exactly which permissions you need and which questions only the owner can answer. Do not make changes.`;
  return <section className="card card-wide">
    <div className="card-head"><h2>Setup checklist</h2><CopyButton value={task} label="Copy setup task" /></div>
    <p className="small muted">Choose the steps relevant to this site. Saved connections and property links do not guarantee current access.</p>
    {data.next.length > 0 && <ul>{data.next.map(step =>
      <li key={step.page + step.task}><Link href={rootPath(site_url, step.page)}>{step.task}</Link></li>)}</ul>}
    <details><summary>Provider coverage ({data.integrations.filter(i => i.state === "observed").length} with reports)</summary>
      {data.integrations.map(i => <IntegrationRow key={i.provider} item={i} site={site_url} />)}
    </details>
  </section>;
}
