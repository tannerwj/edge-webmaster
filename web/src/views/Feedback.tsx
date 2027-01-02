import { useEffect, useRef, useState } from "react";
import { api, errText } from "../api";

interface Report {
  id: number;
  type: string;
  title: string;
  message: string;
  status: string;
  details: string;
}

export function Feedback() {
  const [reports, setReports] = useState<Report[]>([]);
  const [status, setStatus] = useState("");
  const [sending, setSending] = useState(false);
  const retry = useRef<{ payload: string; key: string } | null>(null);
  async function load() {
    const { res, data } = await api<{ reports: Report[] }>("/api/feedback");
    if (res.ok) setReports(data.reports);
    else setStatus(errText(data, "Could not load feedback."));
  }
  const unreachable = () => setStatus("Could not reach the workspace.");
  useEffect(() => { void load().catch(unreachable); }, []);
  async function send(form: HTMLFormElement) {
    setSending(true);
    try {
      const fields = Object.fromEntries(new FormData(form));
      const payload = JSON.stringify(fields);
      if (retry.current?.payload !== payload) retry.current = { payload, key: crypto.randomUUID() };
      const { res, data } = await api<{ id: number }>("/api/feedback", {
        method: "POST",
        body: JSON.stringify({ ...fields, submission_key: retry.current.key }),
      });
      if (!res.ok) { setStatus(errText(data, "Could not send feedback.")); return; }
      setStatus(`Filed with this deployment’s maintainer as #${data.id}.`);
      retry.current = null;
      form.reset();
      void load().catch(() => undefined);
    } catch {
      setStatus("Delivery could not be confirmed. Retry with the same text to recover the original receipt.");
    } finally {
      setSending(false);
    }
  }
  async function update(id: number, next: string) {
    const { res, data } = await api("/api/feedback", { method: "PATCH", body: JSON.stringify({ id, status: next }) });
    if (res.ok) await load();
    else setStatus(errText(data, "Could not update feedback."));
  }
  return <div className="agent-page">
    <h1>Feedback</h1>
    <section className="card">
      <h2>Send feedback</h2>
      <p>Only this deployment’s administrators can read your report. The form sends the text you enter.</p>
      <form onSubmit={e => { e.preventDefault(); void send(e.currentTarget); }}>
        <label>Type<select name="type"><option value="bug">Bug</option><option value="feature">Feature</option><option value="praise">Praise</option><option value="question">Question</option></select></label>
        <label>Title<input name="title" maxLength={200} required /></label>
        <label>Details (optional)<textarea name="body" rows={5} maxLength={16000} />
          <small>Up to 16,000 characters. Headings and line breaks are preserved.</small>
        </label>
        <details><summary>Add structured details</summary>
          <label>Task<textarea name="task" maxLength={1000} /></label>
          <label>Expected result<textarea name="expected" maxLength={1000} /></label>
          <label>Actual result<textarea name="actual" maxLength={1000} /></label>
          <label>Workaround<textarea name="workaround" maxLength={1000} /></label>
          <label>Impact<select name="impact"><option value="">Unspecified</option><option value="blocked">Blocked</option><option value="worked_around">Worked around it</option><option value="completed">Completed</option></select></label>
        </details>
        <button disabled={sending}>{sending ? "Sending…" : "Send feedback"}</button>
      </form>
      <p role="status">{status}</p>
    </section>
    <section className="card">
      <h2>Maintainer inbox</h2>
      {!reports.length && <p className="muted">No feedback yet.</p>}
      {reports.map(report => <details key={report.id}>
        <summary>#{report.id} {report.title} · {report.status}</summary>
        <p>{report.type}</p><p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{report.message}</p>
        <dl>{Object.entries<string>(JSON.parse(report.details)).map(([key, value]) =>
          <div key={key}><dt>{key === "impact" ? "Impact" : key[0]?.toUpperCase() + key.slice(1)}</dt>
            <dd style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{key === "impact" ? value.replaceAll("_", " ") : value}</dd></div>)}</dl>
        {["acknowledged", "planned", "finished", "declined"].filter(next => next !== report.status).map(next =>
          <button key={next} type="button" className="ghost" onClick={() => void update(report.id, next).catch(unreachable)}>{next}</button>)}
      </details>)}
    </section>
  </div>;
}
