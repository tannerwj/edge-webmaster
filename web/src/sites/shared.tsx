import { useState, type FormEvent } from "react";
import { reason } from "./client";

export const quantity = (n: number, unit: string) => n + " " + unit + (n === 1 ? "" : "s");
export const when = (time: number) => new Date(time * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function Progress({ error, retry, label = "Loading…" }: { error?: string; retry?: () => void; label?: string }) {
  return <p role="status" className={error ? "result-bad" : "muted"}>{error ?? label}
    {error && retry && <> <button className="ghost btn-small" onClick={retry}>Retry</button></>}</p>;
}

export function Pages({ offset, next, step, change }: {
  offset: number; next: number | null; step: number; change: (n: number) => void;
}) {
  if (!offset && !next) return null;
  return <div className="row">
    <button type="button" className="ghost btn-small" disabled={!offset} onClick={() => change(Math.max(0, offset - step))}>Previous</button>
    <span className="small muted">Page {Math.floor(offset / step) + 1}</span>
    <button type="button" className="ghost btn-small" disabled={!next} onClick={() => next && change(next)}>Next</button>
  </div>;
}

export function useAction() {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(task: () => Promise<string | void>) {
    if (busy) return;
    setMessage(""); setError(""); setBusy(true);
    try { setMessage(await task() || ""); }
    catch (err) { setError(reason(err)); }
    finally { setBusy(false); }
  }
  const submit = (task: (data: FormData, form: HTMLFormElement) => Promise<string | void>) =>
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const form = e.currentTarget;
      void run(() => task(new FormData(form), form));
    };
  return { busy, submit, run, status: error ? <p role="alert" className="result-bad">{error}</p> :
    message ? <p role="status" className="result-ok">{message}</p> : null };
}
