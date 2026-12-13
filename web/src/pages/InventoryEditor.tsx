import { useState } from "react";
import { EXPECTATIONS, type PageView } from "../../../src/pages/model";
import { field, lines, workspace } from "../sites/client";
import { useAction, when } from "../sites/shared";

function timeInput(value?: number | null) {
  if (!value) return "";
  const when = new Date(value * 1000);
  return new Date(when.getTime() - when.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
}

export function InventoryEditor({ item, site_url, reload }: { item: PageView; site_url: string; reload: () => void }) {
  const record = item.inventory;
  const [known, setKnown] = useState(!!record?.links_known);
  const { busy, submit, status } = useAction();
  return <section className="card">
    <div className="card-head"><h2>Inventory record</h2>
      <span className="pill pill-off">{record ? "Revision " + record.revision : "Observed only"}</span></div>
    {record && <>
      <p><strong>{record.title || "Untitled page"}</strong></p>
      <div className="property-tags"><span>Expected · {record.expectation}</span>
        {record.topic && <span>{record.topic}</span>}<span>Intent {record.intent}/5</span></div>
      <small>Observed {when(record.observed_at)}{record.modified_at && " · Modified " + when(record.modified_at)}</small>
      {record.canonical && <small>Expected canonical · {record.canonical}</small>}
      {record.evidence.length > 0 && <><h3>Firsthand evidence</h3><ul>{record.evidence.map(e => <li key={e}>{e}</li>)}</ul></>}
    </>}
    <details>
      <summary>{record ? "Edit page record" : "Add to inventory"}</summary>
      <form onSubmit={submit(async form => {
        const modified = field(form, "modified");
        const page = {
          url: item.url, revision: record?.revision ?? 0, title: field(form, "title"), topic: field(form, "topic"),
          intent: Number(field(form, "intent")), expectation: field(form, "expectation"), canonical: field(form, "canonical"),
          content_hash: field(form, "hash"), evidence: lines(field(form, "evidence")),
          modified_at: modified ? Math.floor(Date.parse(modified) / 1000) : undefined,
          links: known ? lines(field(form, "links")) : undefined,
        };
        const result = await workspace<{ saved: number }>("record_pages", { site_url, pages: [page] });
        if (!result.saved) throw new Error("This record changed while you were editing. Reload the page and try again.");
        reload();
      })}>
        <div className="site-fields">
          <label>Page title<input name="title" maxLength={300} defaultValue={record?.title} /></label>
          <label>Page topic<input name="topic" maxLength={150} defaultValue={record?.topic} /></label>
          <label>Expected behavior<select name="expectation" defaultValue={record?.expectation ?? "index"}>
            {EXPECTATIONS.map(e => <option key={e}>{e}</option>)}</select></label>
          <label>Purchase intent from 1 to 5<input name="intent" required type="number" min={1} max={5} defaultValue={record?.intent ?? 3} /></label>
          <label>Expected canonical URL<input name="canonical" type="url" defaultValue={record?.canonical} placeholder={item.url} /></label>
          <label>Page modified (local time)<input name="modified" type="datetime-local" step={1} defaultValue={timeInput(record?.modified_at)} /></label>
        </div>
        <label>Content SHA-256 (optional)<input name="hash" defaultValue={record?.content_hash} maxLength={64} pattern="[a-fA-F0-9]{64}" /></label>
        <label>Firsthand evidence, one point per line<textarea name="evidence" defaultValue={record?.evidence.join("\n")}
          placeholder="Original test results, product examples, source documents…" /></label>
        <label className="inline-check"><input type="checkbox" checked={known} onChange={e => setKnown(e.target.checked)} />Internal links have been checked</label>
        {known && <label>Outgoing links on this site, one per line<textarea name="links" defaultValue={item.links.outgoing.join("\n")} /></label>}
        {!known && !!record?.links_known && <small>Saving with this unchecked clears previous outgoing links.</small>}
        <button disabled={busy}>Save page record</button>{status}
      </form>
    </details>
  </section>;
}
