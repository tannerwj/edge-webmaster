import type { ReactNode } from "react";
import type { Finding } from "../../../src/signals/search";

export function External({ url }: { url: string }) {
  const dest = URL.parse(url);
  if (!dest || !["http:", "https:"].includes(dest.protocol) || dest.username || dest.password)
    return <span>{url}</span>;
  return <a href={dest.href} target="_blank" rel="noreferrer">{url} ↗</a>;
}

export function FindingView({ item, children }: { item: Finding; children?: ReactNode }) {
  return <article className="finding">
    <div className="finding-heading">
      <span className="priority" title="Relative priority out of 100" aria-label={"Priority " + item.priority}>{item.priority}</span>
      <h3>{item.title}</h3>
    </div>
    {item.query && <strong>“{item.query}”</strong>}
    <p>{item.evidence}</p>
    <p className="next-action">{item.action}</p>
    {item.url && <External url={item.url} />}
    {item.related_url && <External url={item.related_url} />}
    {children}
  </article>;
}
