import { useState } from "react";
import { api, errText } from "../api";
import { labels } from "../sites/client";
import type { Provider } from "../../../src/sites/model";
import { needsWebsite, SetupSummary, WebsiteAccess, websiteSettings,
  type WebsiteGrant, type WebsitePermission, type WebsiteAssignment } from "./WebsiteAccess";

const rootOf = (p: WebsitePermission) => p.grants.sites![0]!;
const host = (p: WebsitePermission) => new URL(rootOf(p)).hostname;

interface Props {
  url: string;
  writable: boolean;
  original: Pick<WebsitePermission, "onboarding" | "submissions"> & { grants?: Record<string, string[]> | null };
  assignment?: WebsiteAssignment;
  update: (value: WebsiteAssignment) => void;
  expired?: boolean;
  canLabel?: boolean;
}

export function AssignedWebsites({ url, writable, original, assignment, update, expired, canLabel }: Props) {
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<{ site?: WebsitePermission; remove?: boolean }>();
  const [value, setValue] = useState<WebsiteGrant | null>(null);
  const [label, setLabel] = useState(assignment?.label ?? "");
  const [level, setLevel] = useState("read");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const { websites, version } = assignment ?? { version: 0, websites: original.grants?.sites?.length ?
    [{ ...original, scope: writable ? "write" : "read", grants: original.grants }] : [] };
  const target = edit?.site;
  function begin(site?: WebsitePermission, remove = false) {
    setLevel(site?.scope ?? (writable ? "managed" : "read"));
    setValue(null);
    setSuccess("");
    setError("");
    setEdit({ site, remove });
  }
  async function save(renaming = false) {
    if (busy || (!renaming && !edit)) return;
    const replacement = !renaming && !edit?.remove && value ? { scope: level === "read" ? "read" : "write", ...websiteSettings(value, level) } : null;
    if (!renaming && !edit?.remove && (!replacement || needsWebsite(value, level))) return;
    const keep = websites.filter(site => !target || rootOf(site) !== rootOf(target))
      .map(site => ({ site_url: rootOf(site), keep: true }));
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const { res, data } = await api<WebsiteAssignment>(url, { method: "PATCH",
        body: JSON.stringify({ version, ...(renaming && { label }), websites: replacement ? [...keep, replacement] : keep }) });
      if (!res.ok) return setError(errText(data, "Could not update website access."));
      update(data);
      setEdit(undefined);
      setLabel(data.label ?? "");
      setSuccess(renaming ? "Connection label saved." : "Access updated. The next request uses these permissions.");
    } catch {
      setError("Could not confirm the change. Reload Agent access before retrying.");
    } finally { setBusy(false); }
  }
  if (!websites.length) return <small>Connection unavailable.</small>;
  return <div className="assigned">
    {canLabel && !open ? <small>{websites.map(s => host(s) + " · " + (s.scope === "read" ? "Read only" : s.submissions ? "Automatic submissions" : "Submission review")).join(" / ")}</small> : websites.map(site => <div key={rootOf(site)} className="assignment">
      <div><strong>{host(site)}</strong> · {site.scope === "read" ? "Read only" : "Read and write"}
        <small>{Object.keys(site.grants).filter(key => key !== "sites").map(key =>
          key === "pagespeed" ? "PageSpeed" : labels[key as Provider]).join(" · ") || "Workspace only"}</small>
        <SetupSummary setup={site.onboarding} submissions={site.submissions} />
        {site.scope === "write" && !site.submissions && <small>Review each submission</small>}
      </div>
      {open && !edit && <div className="row">
        <button type="button" className="ghost" disabled={busy} onClick={() => begin(site)} aria-label={"Edit " + host(site)}>Edit</button>
        {websites.length > 1 && <button type="button" className="ghost" disabled={busy} onClick={() => begin(site, true)} aria-label={"Remove " + host(site)}>Remove</button>}
      </div>}
    </div>)}
    {!expired && !edit && <div className="row">
      <button type="button" disabled={busy} className="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Done" : "Manage websites"}</button>
      {open && <button type="button" disabled={busy} onClick={() => begin()}>Add website</button>}
    </div>}
    {open && canLabel && !edit && <form onSubmit={e => { e.preventDefault(); void save(true); }}>
      <label>Connection label<input maxLength={80} placeholder="e.g. Muse editorial" value={label} onChange={e => setLabel(e.target.value)} /></label>
      <button className="ghost" disabled={busy || label === (assignment?.label ?? "")}>Save label</button>
    </form>}
    {error && !edit && <p role="alert">{error}</p>}
    {success && <small role="status">{success}</small>}
    {edit && <form onSubmit={e => { e.preventDefault(); void save(); }}>
      {edit.remove && target ? <p>Remove access to <strong>{host(target)}</strong>? The website and its reports stay saved.</p> : <>
        <label>Website permissions<select value={level} onChange={e => {
          setLevel(e.target.value);
          if (value) setValue({ ...value, onboarding: undefined, submissions: undefined });
        }}>
          {writable && <><option value="managed">Manage this site</option><option value="review">Manage with submission review</option>
            <option value="write">Custom access</option></>}
          <option value="read">Read only</option></select></label>
        {!writable && <small>This connection is read-only. For write access, connect again with write permission.</small>}
        <WebsiteAccess initial={target ? rootOf(target) : ""} editing={target} level={level}
          value={value} change={setValue} exclude={websites.map(rootOf)} />
      </>}
      {target && <small>Saving withdraws pending submissions and unfinished verification proofs for this domain.</small>}
      {error && <p role="alert">{error}</p>}
      <div className="row"><button disabled={busy || !edit.remove && needsWebsite(value, level)}>
        {busy ? "Saving…" : edit.remove ? "Remove access" : "Save access"}</button>
        <button type="button" className="ghost" disabled={busy} onClick={() => {setError(""); setEdit(undefined);}}>Cancel</button></div>
    </form>}
  </div>;
}
