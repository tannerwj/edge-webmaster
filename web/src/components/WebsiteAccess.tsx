import { useEffect, useState } from "react";
import { labels, reason, workspace } from "../sites/client";
import type { Onboarding, Properties, Provider, SiteSummary } from "../../../src/sites/model";

type Website = SiteSummary & { properties: Properties };
export type WebsiteGrant = { site_url: string; revision: number; providers: string[]; onboarding?: Onboarding };
export const accessLabels = { site: "One website", review: "Workspace and provider reads", direct: "Direct tools" };

async function websites() {
  const result: Website[] = [];
  let after: string | null = null;
  do {
    const page: { sites: Website[]; next: string | null } =
      await workspace("list_sites", { after: after ?? "", limit: 100 });
    result.push(...page.sites);
    after = page.next;
  } while (after);
  return result;
}

export function WebsiteAccess({ initial, value, change, write }: {
  write: boolean;
  initial: string; value: WebsiteGrant | null; change: (next: WebsiteGrant | null) => void;
}) {
  const [sites, setSites] = useState<Website[]>();
  const [error, setError] = useState("");
  const selected = sites?.find(s => s.site_url === value?.site_url);
  function select(site?: Website) {
    change(site ? { site_url: site.site_url, revision: site.revision, providers: [...Object.keys(site.properties), "pagespeed"] } : null);
  }
  useEffect(() => {
    let active = true;
    websites().then(all => {
      if (!active) return;
      setSites(all);
      select(all.find(s => s.site_url === initial));
    }, err => { if (active) setError(reason(err)); });
    return () => { active = false; };
  }, [initial]);
  if (error) return <p role="alert">{error}</p>;
  if (!sites) return <p>Loading websites…</p>;
  if (!sites.length) return <p><a href="/sites">Save a website</a> to grant access to its reports.</p>;
  return <fieldset className="grants"><legend>Website reports</legend>
    <select aria-label="Website" required value={selected?.site_url ?? ""}
      onChange={e => select(sites.find(s => s.site_url === e.target.value))}>
      <option value="">Choose a website…</option>
      {sites.map(site => <option key={site.site_url} value={site.site_url}>{new URL(site.site_url).hostname} · {site.name}</option>)}
    </select>
    {value && selected && <>
      <p className="muted small">Includes this site's profile, inventory, research and history. Choose which linked reports to allow. Changing a link needs a new grant.</p>
      {Object.entries({ ...selected.properties, pagespeed: selected.site_url }).map(([ns, link]) => {
        const enabled = value.providers.includes(ns);
        return <label key={ns}><input type="checkbox" checked={enabled} onChange={() =>
          change({ ...value, providers: enabled ? value.providers.filter(x => x !== ns) : [...value.providers, ns] })} />
          {ns === "pagespeed" ? "PageSpeed" : labels[ns as Provider]} · {link}</label>;
      })}
      {write && <SetupOptions links={selected.properties} setup={value.onboarding} change={onboarding => change({ ...value, onboarding })} />}
    </>}
  </fieldset>;
}

export function SetupSummary({ setup }: { setup?: Onboarding }) {
  if (!setup) return null;
  return <small>Property setup · {Object.entries(setup).map(([key, setting]) =>
    labels[key as Provider] + (setting === true ? "" : " (" + (setting === "domain_cloudflare" ? "domain and Cloudflare TXT" : setting) + ")")).join(" / ")}</small>;
}

function SetupOptions({ links, setup = {}, change }: {
  links: Properties; setup?: Onboarding; change: (settings?: Onboarding) => void;
}) {
  function set(key: keyof Onboarding, value: string | boolean) {
    const next = { ...setup, [key]: value };
    if (!value) delete next[key];
    change(Object.keys(next).length ? next : undefined);
  }
  if (links.gsc && links.bing && links.ga4 && links.indexnow) return null;
  return <fieldset><legend>Property setup · optional</legend>
    <p className="small">Allow this agent to create, verify, link and collect reports for the selected services. Submissions still need your approval.</p>
    {!links.gsc && <label>Search Console property setup<select value={setup.gsc ?? ""} onChange={e => set("gsc", e.target.value)}>
      <option value="">No setup</option><option value="prefix">HTTPS prefix · this host</option>
      <option value="domain">Domain · publish TXT separately</option>
      <option value="domain_cloudflare">Domain · add Google TXT via Cloudflare</option></select>
      {setup.gsc?.startsWith("domain") && <span className="small">Domain access includes all protocols and subdomains.
        {setup.gsc === "domain_cloudflare" && " Allow adding only Google’s TXT record to this exact zone. Requires Zone Read and DNS Write."}</span>}</label>}
    {(["bing", "indexnow"] as const).map(key => !links[key] && <label key={key}>
      <input type="checkbox" checked={!!setup[key]} onChange={e => set(key, e.target.checked)} /> {labels[key]}</label>)}
    {!links.ga4 && <label>GA4 account ID (optional)<input inputMode="numeric" pattern="[1-9][0-9]{0,21}" maxLength={22}
      value={setup.ga4 ?? ""} onChange={e => set("ga4", e.target.value.trim())} />
      <span className="small muted">Enter the parent ID to allow one property and web stream. Find it in <a href="/connections/google-analytics" target="_blank" rel="noopener noreferrer">Google Analytics 4 → Test connection</a>.</span></label>}
  </fieldset>;
}
